---
description: Run the full check (typecheck, tests, web build) and report only what matters
allowed-tools: Bash(npm run check:*), Bash(npm test:*), Bash(npm run typecheck:*), Bash(git status:*), Bash(git diff:*)
---
Run `npm run check` in this repo and report the result.

- If everything passes, answer in one line with the number of tests, nothing else.
- If something fails: name the first failing step (typecheck, a specific test, or the web build), show the exact error, and explain the root cause in one or two sentences.
- Fix the code, not the test, unless the test itself is wrong, and say so if it is. Never skip, delete or loosen a test to make the check pass.
- Do not push or commit.
- Finish with `git status --short` so I can see which files changed.
