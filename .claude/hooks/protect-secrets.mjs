#!/usr/bin/env node
/**
 * PreToolUse hook. Blocks edits to files that hold tokens or live data:
 *   - anything named users.json (the token registry)
 *   - anything under data/ (SQLite databases, MCP user data)
 *   - .env files and SQLite files (*.db, *.db-wal, *.db-shm)
 * For Edit/Write tools it checks the file path. For Bash it looks for a protected path in the
 * command together with something that writes (redirect, tee, sed -i, rm, mv, cp, Set-Content...).
 * Reading is allowed.
 *
 * Exit 2 = block (stderr is shown to Claude). Exit 0 = allow. Unreadable input exits 1, which
 * shows an error but does not block, so a changed hook payload cannot lock every edit.
 * Blocking is a speed bump for Claude, not a security boundary: the user can still edit by hand.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

const slashes = (s) => s.replace(/\\/g, "/");

/** Returns a project-relative, normalised path, or the cleaned absolute path if outside the project. */
function normalise(raw, projectDir) {
  let p = slashes(raw.trim());
  const root = slashes(projectDir).replace(/\/+$/, "");
  const absolute = /^[a-zA-Z]:\//.test(p) || p.startsWith("/");
  if (absolute && root && p.toLowerCase().startsWith(root.toLowerCase() + "/")) p = p.slice(root.length + 1);
  p = path.posix.normalize(p).replace(/^\.\//, "");
  return p;
}

export function protectedReason(raw, projectDir) {
  if (!raw) return null;
  const p = normalise(raw, projectDir);
  const lower = p.toLowerCase();
  const base = lower.split("/").pop() ?? "";
  const insideProject = !(/^[a-z]:\//.test(lower) || lower.startsWith("/") || lower.startsWith("../"));

  if (base === "users.json") return "the MCP token registry";
  if (base === ".env" || base.startsWith(".env.")) return "an environment file";
  if (/\.db(-wal|-shm)?$/.test(base)) return "a SQLite database";
  if (insideProject && (lower === "data" || lower.startsWith("data/"))) return "live data";
  return null;
}

const BASH_WRITE =
  /(^|[\s;&|(])(rm|rmdir|mv|cp|tee|truncate|dd|del|erase|rd|ren|move|copy|chmod|chown|Remove-Item|Move-Item|Copy-Item|Set-Content|Add-Content|Out-File|Clear-Content|New-Item|ri|mi|sc|ac)(\s|$)|>>?|\bsed\s+(-[a-z]*i|--in-place)|\bperl\s+-[a-z]*i|\bgit\s+(rm|clean|checkout|restore)\b/i;

export function evaluate(payload, projectDir) {
  const tool = payload?.tool_name;
  const input = payload?.tool_input ?? {};

  if (WRITE_TOOLS.has(tool)) {
    const target = input.file_path ?? input.notebook_path;
    const why = protectedReason(target, projectDir);
    return why ? { block: true, target, why } : { block: false };
  }

  if (tool === "Bash" && typeof input.command === "string" && BASH_WRITE.test(input.command)) {
    const tokens = input.command.match(/[^\s"'`;&|<>()=]+/g) ?? [];
    for (const t of tokens) {
      const why = protectedReason(t, projectDir);
      if (why) return { block: true, target: t, why };
    }
  }
  return { block: false };
}

function main() {
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, "utf8"));
  } catch (e) {
    console.error(`protect-secrets hook could not read its input: ${e.message}`);
    process.exit(1);
  }
  const projectDir = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
  const verdict = evaluate(payload, projectDir);
  if (verdict.block) {
    console.error(
      `Blocked: ${verdict.target} is ${verdict.why}. Do not edit it directly.\n` +
        "Use `npm run mcp:user -- add|list|revoke` for tokens, or `npm run demo:reset -- --yes` to reset demo data.\n" +
        "If this change is really needed, ask the user to make it in their own terminal."
    );
    process.exit(2);
  }
  process.exit(0);
}

if (import.meta.url === new URL(process.argv[1], "file://").href || process.argv[1]?.endsWith("protect-secrets.mjs")) main();
