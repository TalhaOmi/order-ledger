import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface McpUser {
  id: string;
  name: string;
  /** Read-only users never even see the write tools. */
  readOnly: boolean;
  /** sha256 of the token. The token itself is shown once at creation and never stored. */
  tokenHash: string;
  createdAt: string;
}

/** Also used as a file name, so it must not allow path separators or dots. */
export const USER_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/**
 * File-backed token registry. Tokens are 256 bits of randomness, so a fast hash is enough
 * (there is nothing to brute-force); comparison is constant-time. The file is re-read when it
 * changes, so `revoke` takes effect on a running server without a restart.
 */
export class TokenRegistry {
  private cache: { mtimeMs: number; users: McpUser[] } | null = null;

  constructor(private readonly file: string) {}

  users(): McpUser[] {
    if (!existsSync(this.file)) return [];
    const { mtimeMs } = statSync(this.file);
    if (!this.cache || this.cache.mtimeMs !== mtimeMs) {
      const parsed = JSON.parse(readFileSync(this.file, "utf8")) as McpUser[];
      this.cache = { mtimeMs, users: parsed };
    }
    return this.cache.users;
  }

  add(id: string, opts: { name?: string; readOnly?: boolean } = {}): { user: McpUser; token: string } {
    if (!USER_ID.test(id)) throw new Error("User id must be 1-32 chars: lowercase letters, digits, - or _, starting with a letter or digit");
    if (this.users().some((u) => u.id === id)) throw new Error(`User "${id}" already exists (revoke it first to issue a new token)`);
    const token = `ol_${randomBytes(32).toString("base64url")}`;
    const user: McpUser = {
      id,
      name: opts.name?.trim() || id,
      readOnly: opts.readOnly ?? false,
      tokenHash: hashToken(token),
      createdAt: new Date().toISOString()
    };
    this.save([...this.users(), user]);
    return { user, token };
  }

  /** Removes the token. The user's data stays on disk. */
  revoke(id: string): boolean {
    const users = this.users();
    if (!users.some((u) => u.id === id)) return false;
    this.save(users.filter((u) => u.id !== id));
    return true;
  }

  authenticate(token: string): McpUser | null {
    if (token.length < 8 || token.length > 200) return null;
    const given = Buffer.from(hashToken(token), "hex");
    let found: McpUser | null = null;
    for (const u of this.users()) {
      // No early exit: time does not depend on which user matched.
      if (timingSafeEqual(given, Buffer.from(u.tokenHash, "hex"))) found = u;
    }
    return found;
  }

  private save(users: McpUser[]): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(users, null, 2) + "\n", { mode: 0o600 });
    renameSync(tmp, this.file);
    this.cache = null;
  }
}

/** Pulls the token out of an `Authorization: Bearer <token>` header. */
export function bearerToken(header: string | undefined): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  return m ? m[1]! : null;
}
