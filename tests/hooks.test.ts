import { spawnSync } from "node:child_process";
import { join } from "node:path";

const root = join(__dirname, "..");
const hook = join(root, ".claude", "hooks", "protect-secrets.mjs");

function run(payload: unknown, projectDir = root) {
  const r = spawnSync(process.execPath, [hook], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
    encoding: "utf8"
  });
  return { code: r.status, stderr: r.stderr };
}
const edit = (file_path: string, tool_name = "Edit") => ({ tool_name, tool_input: { file_path } });
const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });

describe("protect-secrets hook: edit tools", () => {
  it.each([
    "data/mcp/users.json",
    "data\\mcp\\users.json", // Windows separators
    "./data/mcp/users.json",
    "data/../data/mcp/users.json", // path tricks
    "src/../data/ledger.db",
    "DATA/MCP/USERS.JSON", // case
    "users.json",
    "somewhere/else/users.json",
    ".env",
    ".env.local",
    "data/mcp/users/alice.db",
    "backup/ledger.db-wal"
  ])("blocks Edit of %s", (file) => {
    const r = run(edit(file));
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/Blocked/);
    expect(r.stderr).toMatch(/npm run mcp:user/);
  });

  it("blocks Write and MultiEdit too, and uses an absolute path inside the project", () => {
    expect(run(edit(join(root, "data", "mcp", "users.json"), "Write")).code).toBe(2);
    expect(run(edit("data/x.txt", "MultiEdit")).code).toBe(2);
    expect(run({ tool_name: "NotebookEdit", tool_input: { notebook_path: "data/n.ipynb" } }).code).toBe(2);
  });

  it("blocks a Windows absolute path under the project dir", () => {
    const r = run(edit("E:\\Proj\\order-ledger\\data\\mcp\\users.json"), "E:\\Proj\\order-ledger");
    expect(r.code).toBe(2);
  });

  it.each(["src/ledger.ts", "README.md", "tests/mcp.test.ts", "samples/bank-statement.csv", "database.ts", "metadata/notes.md", "src/data.ts"])(
    "allows Edit of %s",
    (file) => expect(run(edit(file)).code).toBe(0)
  );
});

describe("protect-secrets hook: Bash", () => {
  it.each([
    "echo '[]' > data/mcp/users.json",
    "echo x>>data/mcp/users.json",
    "sed -i 's/a/b/' data/mcp/users.json",
    "rm -rf data",
    "rm data/ledger.db",
    "mv data/mcp/users.json /tmp/x",
    "cp /tmp/evil.json data/mcp/users.json",
    "tee data/mcp/users.json < in.txt",
    "Set-Content -Path data\\mcp\\users.json -Value '[]'",
    "Remove-Item -Recurse data",
    "git rm data/mcp/users.json",
    "echo SECRET=1 > .env"
  ])("blocks: %s", (command) => expect(run(bash(command)).code).toBe(2));

  it.each([
    "cat data/mcp/users.json", // reading is fine
    "ls data",
    "npm run mcp:user -- add alice",
    "npm run demo:reset -- --yes",
    "npm run check",
    "git status",
    "echo hello > notes.txt",
    "rm -rf dist",
    "grep -rn metadata src"
  ])("allows: %s", (command) => expect(run(bash(command)).code).toBe(0));
});

describe("protect-secrets hook: robustness", () => {
  it("ignores other tools", () => {
    expect(run({ tool_name: "Read", tool_input: { file_path: "data/mcp/users.json" } }).code).toBe(0);
    expect(run({ tool_name: "Glob", tool_input: { pattern: "**/*" } }).code).toBe(0);
  });

  it("reports unreadable input as a non-blocking error instead of locking every edit", () => {
    const r = run("not json");
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/could not read its input/);
  });

  it("the settings file wires the hook to the right tools", () => {
    const s = JSON.parse(require("node:fs").readFileSync(join(root, ".claude", "settings.json"), "utf8"));
    const entry = s.hooks.PreToolUse[0];
    for (const t of ["Edit", "Write", "MultiEdit", "Bash"]) expect(entry.matcher).toContain(t);
    expect(entry.hooks[0].command).toContain("protect-secrets.mjs");
  });
});

describe("typecheck-after-edit hook", () => {
  const post = join(root, ".claude", "hooks", "typecheck-after-edit.mjs");
  const run = (input: string) => spawnSync(process.execPath, [post], { input, encoding: "utf8", cwd: root });
  it("ignores non-TypeScript files and bad input without blocking", () => {
    expect(run(JSON.stringify({ tool_input: { file_path: "README.md" } })).status).toBe(0);
    expect(run("not json").status).toBe(0);
  });
  it("is wired to edits and settings deny reading the token registry", () => {
    const s = JSON.parse(require("node:fs").readFileSync(join(root, ".claude", "settings.json"), "utf8"));
    expect(s.hooks.PostToolUse[0].matcher).toBe("Edit|Write|MultiEdit");
    expect(s.hooks.PostToolUse[0].hooks[0].command).toContain("typecheck-after-edit.mjs");
    expect(s.permissions.deny).toEqual(expect.arrayContaining(["Read(**/users.json)", "Edit(**/users.json)"]));
  });
});
