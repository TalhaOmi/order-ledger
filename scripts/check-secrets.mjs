#!/usr/bin/env node
/**
 * Fails if a secret-looking value or a file that should never be committed is found.
 *   node scripts/check-secrets.mjs --staged   what is about to be committed (git pre-commit hook)
 *   node scripts/check-secrets.mjs --all      every file in the working tree (CI, `npm run check`)
 *   node scripts/check-secrets.mjs a.txt b.md specific files
 * Never prints a secret, only the file, line and rule. Add `secrets:allow` to a line to skip it.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RULES = [
  { name: "ledger MCP token", re: /\bol_[A-Za-z0-9_-]{43}\b/ },
  { name: "private key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { name: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { name: "AWS access key id", re: /\bAKIA[0-9A-Z]{16}\b/ }
];

const FORBIDDEN_FILE = [
  { name: "environment file", test: (b) => (b === ".env" || b.startsWith(".env.")) && b !== ".env.example" },
  { name: "MCP token registry", test: (b) => b === "users.json" },
  { name: "SQLite database", test: (b) => /\.db(-wal|-shm)?$/.test(b) }
];

const SKIP_DIRS = new Set(["node_modules", "dist", "data", ".git", "coverage"]);
const SKIP_FILES = new Set(["package-lock.json"]);

export function scanText(file, text) {
  const findings = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.includes("secrets:allow")) return;
    for (const rule of RULES) if (rule.re.test(line)) findings.push({ file, line: i + 1, rule: rule.name });
  });
  return findings;
}

export function checkFileName(file) {
  const base = path.basename(file);
  const hit = FORBIDDEN_FILE.find((r) => r.test(base));
  return hit ? [{ file, line: 0, rule: `${hit.name} must not be committed` }] : [];
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else if (!SKIP_FILES.has(entry.name)) out.push(path.join(dir, entry.name));
  }
  return out;
}

const looksBinary = (buf) => buf.subarray(0, 8000).includes(0);

function scanFile(file, read) {
  const findings = checkFileName(file);
  let buf;
  try {
    buf = read(file);
  } catch {
    return findings;
  }
  if (looksBinary(buf) || buf.length > 2_000_000) return findings;
  return findings.concat(scanText(file, buf.toString("utf8")));
}

function main() {
  const args = process.argv.slice(2);
  let findings = [];
  if (args[0] === "--staged") {
    const names = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACM", "-z"], { encoding: "utf8" })
      .split("\0")
      .filter(Boolean);
    // Read what is staged, not the working copy, so `git add -p` cannot hide a secret.
    for (const f of names) findings.push(...scanFile(f, (x) => execFileSync("git", ["show", `:${x}`], { maxBuffer: 20_000_000 })));
  } else {
    const files = args.length && args[0] !== "--all" ? args : walk(".");
    for (const f of files) findings.push(...scanFile(f, (x) => readFileSync(x)));
  }

  if (findings.length) {
    console.error("Possible secrets found:");
    for (const f of findings) console.error(`  ${f.file}${f.line ? `:${f.line}` : ""}  ${f.rule}`);
    console.error("Remove them (rotate any real token), or add `secrets:allow` to a line that is a harmless example.");
    process.exit(1);
  }
  console.log("No secrets found.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
