---
name: reviewly
description: Open or focus a PR, branch comparison, or commit in the operator’s local Reviewly desktop for human review. Use for Reviewly tab control and explicit review handoffs.
---

Use the installed `reviewlyctl` or this skill’s `scripts/reviewlyctl` on the operator’s Linux desktop. Run from the relevant worktree or supply its absolute path. When asked for a reference only, give the replayable command without opening a window. Use `--dry-run` before the subcommand to check resolution.

- Open an immutable local revision with `reviewlyctl commit HEAD --repo /path/to/worktree`. For a repeatable handoff, quote the resolved full SHA in the command you give the operator.
- Open a live branch comparison with `reviewlyctl branch feature/example --base origin/main --repo /path/to/worktree`. Omitting the head uses the current branch. Use the actual target branch for stacked work. If the intended base is unclear, resolve it from the task or ask. Local and remote-tracking refs must exist. No checkout or fetch is needed for existing refs.
- Open a PR with `reviewlyctl pr 'owner/repo#42'` or its HTTPS pull URL. For an individual PR commit add `--commit FULL_SHA`. Prefer the PR for a handoff involving GitHub discussions.
- Inspect tabs with `reviewlyctl list`. Pass the exact returned key as a single quoted argument to `reviewlyctl focus KEY`. Opening the same target focuses its existing tab. Different targets get separate tabs.

An open command starts Reviewly if needed. A successful response confirms tab selection. The diff may still be loading or showing a previously saved revision. For exact revision review prefer a commit. If confirmation times out, check the tab list before retrying. Report the tab title and relevant SHA, base or PR URL. Keep unrelated tab details private. Opening a review does not authorize posting comments, approving, or merging.
