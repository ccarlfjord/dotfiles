---
name: git-commits
description: >
  House rules for committing, writing commit messages, and the pull request that may
  follow. Use whenever you're about to commit, amend, push, or open or update a PR, when
  asked to write or improve a commit message or PR description, or when reviewing
  a commit or PR against house conventions.
---

# Git commits and pull requests

- Branch names carry the Jira key when one is obvious: `dip-1234-short-slug`, lowercase
  key, hyphens, no slashes. Obvious means the user named the ticket or the work came
  out of it. Never search Jira for a plausible match, and use no key when there isn't one.
- One logical change per commit. Don't bundle unrelated edits, and don't commit files
  the task didn't touch.
- Read `git status` first, then stage by path. Never `git add -A` or `git add .`: the
  tree may hold the user's work in progress.
- Write against the base branch, not against this branch's history. The message
  describes the final state vs main, so drop anything that was added and then reworked
  or deleted along the way. Never mention removing something main never had: "remove
  the foo shim" is wrong when the shim was born on this branch.
- Re-read the diff the way a reviewer will see it against main before committing, and
  drop iteration debris that no longer earns its place.
- Deleting and modifying existing code is heavily incentivised over adding new code.
  Adding is the easy move and the one nobody dares remove later, so prefer a diff that
  removes or reuses what is already there and replace old code rather than sitting new
  code beside it. Deletions the change does not need are their own commit.
- Conventional commits (`feat:`, `fix(scope):`, `chore:`, `docs:`) with an imperative
  subject under 72 chars. Body only per Commit messages below.
- Leave Jira ticket IDs out of code comments unless the comment is a `TODO:`;
  the PR description carries the ticket link instead.
- Amend, rebase, fixup and squash are fine on this session's own unpushed commits, to
  leave a clean final state. Never rewrite a pushed commit, and never rewrite anyone
  else's.
- After committing, tell the user the SHA and one line on what is in it. Committing
  ends the agent's part: pushing and opening the PR wait for the user's explicit
  go-ahead in the conversation, draft or not. Until then hand over the branch name with
  the PR description ready for them to open.

## Commit messages

The subject states the change and is usually the whole message. A body is earned only
by a breaking change, a deploy or migration step someone must run, or a fix whose
cause a reviewer would misread from the diff. "It explains the why" is not a trigger:
most diffs explain themselves.

- Max 3 lines, no bullets, never a list of files.
- No process narration ("first refactored the writer, then wired the flag"). It states
  the end state vs main, like everything else here.

## PR descriptions

Two numbered sections, one line per item, max 5 items each:

```markdown
## Changes
1. Helm chart stops writing the deprecated `scheduler` flag
2. Runner image pinned to the digest CI builds

## Verification
1. `helm template .` shows no `scheduler` key
2. Deployed to staging, pods stayed Ready for 10 min
```

- Whole body under ~15 lines. Over that, cut from the top: background, motivation,
  file lists, the investigation story, anything the diff or the ticket already says.
- Verification means commands, clicks or observed results. A plan is not verification.
