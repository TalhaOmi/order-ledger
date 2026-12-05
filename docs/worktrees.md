# Git worktrees: a practical guide

A worktree is a second (third, fourth...) folder checked out from the **same repository**, each on its own branch. They share one `.git` history, so there is no re-cloning, but each folder has its own files, `node_modules` and `data/`.

Why it matters here: you can let one Claude session build a feature while you review another branch or fix a bug on `main`, with no stashing and no half-finished changes in the way.

## The five commands

```powershell
git worktree add ..\order-ledger-feature -b feat/my-feature   # new folder + new branch from the current commit
git worktree list                                             # every worktree and its branch
git worktree remove ..\order-ledger-feature                   # delete the folder (refuses if it has uncommitted work)
git worktree prune                                            # forget folders you deleted by hand
git worktree add ..\order-ledger-review origin/some-branch    # inspect an existing branch without touching your work
```

Put worktrees **next to** the repo (`..\name`), not inside it. Claude Code's own worktrees live in `.claude/worktrees/`, which is already in `.gitignore`.

## Rules that explain most surprises

- **One branch, one worktree.** Git refuses to check out the same branch in two folders. That is a safety feature: two places editing one branch would collide.
- **Only tracked files are shared.** Each worktree needs its own `npm install`. Ignored folders (`node_modules`, `dist`, `data/`) are separate, so demo databases and MCP tokens never leak between worktrees.
- **Ports collide.** Two worktrees running `npm run dev` fight over 3001 and 5173. Give the second one its own: `$env:PORT = 3011; $env:MCP_PORT = 3012`.
- **Repository settings are shared.** `git config core.hooksPath .githooks` (the secret-scan hook) applies to every worktree. Branches, tags and remotes are shared too.
- **Finish by merging, then remove.** `git worktree remove` the folder, then `git branch -d` the branch. If you delete the folder in Explorer instead, run `git worktree prune`.

## Practice (10 minutes, safe)

1. From this repo: `git worktree add ..\ledger-practice -b practice/readme`.
2. `cd ..\ledger-practice`, edit one line in `README.md`, `git commit -am "practice"`.
3. Back in the main folder run `git log --oneline -3`. The commit is not here, because it is on another branch.
4. Try `git switch practice/readme` in the main folder and read the error. That is the one-branch-one-worktree rule.
5. `git merge practice/readme`, then `git worktree remove ..\ledger-practice` and `git branch -d practice/readme`.

## With Claude Code

- Start a session inside a worktree and it works only on that branch. `$CLAUDE_PROJECT_DIR`, the hook and the commands all follow the folder you started in.
- Claude Code can create a worktree for you (`claude --worktree <name>`; check `claude --help` for the flag in your version), and subagents can be told to run in an isolated worktree.
- Good fit: independent tasks (a new MCP tool vs. a README pass). Bad fit: two tasks that edit the same files, since you will just move the merge conflict to later.
- Habit: one worktree per task, one task per Claude session, run `/verify` before merging.
