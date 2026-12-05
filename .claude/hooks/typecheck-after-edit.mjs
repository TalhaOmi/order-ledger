#!/usr/bin/env node
// PostToolUse hook: after Claude edits a .ts/.tsx file, run the typecheck and
// feed any errors straight back (exit 2 sends stderr to Claude). Silent otherwise.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

let payload;
try {
  payload = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0); // bad input must never block work
}
const file = String(payload?.tool_input?.file_path ?? "");
if (!/\.(ts|tsx)$/.test(file)) process.exit(0);

const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const r = spawnSync("npx", ["tsc", "--noEmit"], { cwd: dir, encoding: "utf8", shell: process.platform === "win32", timeout: 90_000 });
if (r.status === 0 || r.status === null) process.exit(0);
process.stderr.write(`Typecheck failed after editing ${file}:\n${(r.stdout + r.stderr).split("\n").slice(0, 25).join("\n")}\n`);
process.exit(2);
