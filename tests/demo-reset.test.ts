import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Tenants } from "../src/mcp/tenants";
import { TokenRegistry } from "../src/mcp/tokens";

const root = join(__dirname, "..");
let tmp: string;
beforeEach(() => (tmp = mkdtempSync(join(tmpdir(), "reset-"))));
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const reset = (env: Record<string, string>, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", join(root, "src", "mcp", "demo-reset.ts"), ...args], {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8"
  });

describe("demo-reset", () => {
  it("does nothing without --yes and says what it would delete", () => {
    const mcp = join(tmp, "mcp");
    mkdirSync(mcp);
    writeFileSync(join(mcp, "users.json"), "[]");
    const r = reset({ MCP_DATA_DIR: mcp, DB_PATH: join(tmp, "ledger.db") });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/re-run with --yes/);
    expect(existsSync(join(mcp, "users.json"))).toBe(true);
  }, 30_000);

  it("refuses to wipe a folder that does not look like ours", () => {
    const precious = join(tmp, "my-documents");
    mkdirSync(precious);
    writeFileSync(join(precious, "thesis.txt"), "important");
    const r = reset({ MCP_DATA_DIR: precious, DB_PATH: join(tmp, "ledger.db") }, "--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Refusing to delete/);
    expect(existsSync(join(precious, "thesis.txt"))).toBe(true);
  }, 30_000);

  it("with --yes replaces everything: fresh tokens, alice has demo data, bob is empty, old data is gone", () => {
    const mcp = join(tmp, "mcp");
    mkdirSync(mcp);
    writeFileSync(join(mcp, "old-state.txt"), "stale");
    writeFileSync(join(tmp, "ledger.db"), "stale");

    const r = reset({ MCP_DATA_DIR: mcp, DB_PATH: join(tmp, "ledger.db") }, "--yes");
    expect(r.status).toBe(0);
    expect(existsSync(join(mcp, "old-state.txt"))).toBe(false);
    expect(existsSync(join(tmp, "ledger.db"))).toBe(false);

    const tokens = r.stdout.match(/ol_[A-Za-z0-9_-]{43}/g) ?? [];
    expect(tokens).toHaveLength(4); // alice and bob, listed once and again in the claude commands
    const registry = new TokenRegistry(join(mcp, "users.json"));
    expect(registry.authenticate(tokens[0]!)?.id).toBe("alice");
    expect(registry.authenticate(tokens[1]!)?.id).toBe("bob");

    const tenants = new Tenants(mcp);
    expect(tenants.ledger("alice").getOrders()).toHaveLength(3);
    expect(tenants.ledger("bob").getOrders()).toHaveLength(0);
    tenants.close();
  }, 30_000);
});
