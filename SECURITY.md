# Security notes

This is a portfolio project, not a hardened service. These notes say what it does protect against and what it does not.

## What is protected

- **User data separation (MCP).** Each token maps to one user and each user has their own database file. Tools take no user id. Tests cover cross-user reads, writes, reconciliation and idempotency keys.
- **Tokens.** 256-bit random, shown once, stored only as a SHA-256 hash, compared in constant time, revocable without a restart. `users.json` is written with mode 600.
- **Secrets in git.** `data/`, `.env*` and database files are ignored, `npm run check:secrets` scans for tokens and keys, and `npm run hooks:install` runs the same scan before every commit.
- **Claude Code guard rails.** `.claude/hooks/protect-secrets.mjs` blocks edits to the token registry, `data/`, `.env` and database files.
- **Input.** Every request body is validated with zod; amounts are integers; CSV rows are validated and one bad row rejects the import.

## What is not protected

- The REST API has **no authentication**. Run it on localhost only.
- The MCP HTTP server uses plain HTTP and binds to `127.0.0.1`. Put TLS in front of it before exposing it.
- Tokens have no expiry, scopes (beyond read-only) or rate limiting.
- The hook is a speed bump for an AI assistant, not a security boundary.

## Reporting

If you find a vulnerability, open a private security advisory on the GitHub repository or contact the author directly rather than filing a public issue.
