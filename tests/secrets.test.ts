import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = join(__dirname, "..", "scripts", "check-secrets.mjs");
// Built at runtime so this file itself never looks like a secret to the scanner.
const fakeToken = "ol_" + "A1b2C3d4".repeat(5) + "xyz";
const fakeGithub = "ghp_" + "a1B2".repeat(9);

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "scan-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function scan(files: Record<string, string>) {
  const paths = Object.entries(files).map(([name, text]) => {
    const p = join(dir, name);
    writeFileSync(p, text);
    return p;
  });
  const r = spawnSync(process.execPath, [script, ...paths], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe("check-secrets", () => {
  it("passes ordinary files, including placeholders and short example tokens", () => {
    const r = scan({ "a.md": "Authorization: Bearer <token>\nLEDGER_TOKEN=ol_not-a-real-token\n", "b.ts": "export const x = 1;\n" });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/No secrets found/);
  });

  it("flags a ledger token and never prints it", () => {
    expect(fakeToken).toHaveLength(46);
    const r = scan({ "notes.md": `line one\ntoken: ${fakeToken}\n` });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/notes\.md:2\s+ledger MCP token/);
    expect(r.err + r.out).not.toContain(fakeToken);
  });

  it("flags other common secrets", () => {
    for (const text of [fakeGithub, "-----BEGIN RSA " + "PRIVATE KEY-----", "AKIA" + "ABCDEFGHIJKLMNOP", "sk-ant-" + "x".repeat(30)]) {
      expect(scan({ "k.txt": text }).code).toBe(1);
    }
  });

  it("honours the secrets:allow marker on an example line", () => {
    expect(scan({ "doc.md": `example ${fakeToken} secrets:allow\n` }).code).toBe(0);
  });

  it("flags files that must never be committed, by name", () => {
    for (const name of [".env", ".env.local", "users.json", "ledger.db", "ledger.db-wal"]) {
      const r = scan({ [name]: "x" });
      expect(r.code).toBe(1);
      expect(r.err).toMatch(/must not be committed/);
    }
    expect(scan({ ".env.example": "PORT=3001" }).code).toBe(0);
  });

  it("skips binary files", () => {
    writeFileSync(join(dir, "bin.dat"), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(fakeToken)]));
    expect(spawnSync(process.execPath, [script, join(dir, "bin.dat")], { encoding: "utf8" }).status).toBe(0);
  });

  it("the whole repository is clean", () => {
    const r = spawnSync(process.execPath, [script, "--all"], { cwd: join(__dirname, ".."), encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });
});
