# Global Instructions

## Session boundary: edit only inside this session's checkout

A session edits exactly one checkout: the directory pi was started in. Before any file edit, commit, branch or other git state change, check the path:

```bash
git -C <dir> rev-parse --show-toplevel   # must equal this session's root
```

If it does not match, stop: do not adapt the change, copy it, or re-implement it here. Hand it off instead (see Cross-repo below): write a handoff and spawn a worker rooted in that repo.

- A request from me to change another repo means "delegate it there". It never lifts the boundary for that edit: "it's two lines", "the tree is dirty anyway", "I already have it open" and "just this once" are not exceptions.
- Worktrees under a repo's `.worktrees/` belong to the session that created them. Another session's worktree is read-only from here, including rebase and conflict resolution: a conflict there is that session's work, not yours.
- Reading is free. So is running another repo's build or tests, if it only writes gitignored output. Publishing is the one write that legitimately crosses repos: pushing the branch that worker created there or opening its PR, once I have said so, never a comment.

## GitHub Access for voiapp Organization

Repositories in the `voiapp` GitHub organization are private. Always use the `gh` CLI (via `gh api`, `gh pr`, `gh issue`, etc.) to access content from `voiapp` repos. Do NOT use web fetching (e.g., `webfetch`, `curl` to github.com or raw.githubusercontent.com) for these repos, as it will fail with 404 errors.

## All external communication goes through the user

Never act on the outside world directly. This includes GitHub comments, reviews, issue replies, Slack messages, and emails. Gather information and draft the content, then hand it to the user to send themselves. Read-only access (viewing PRs, issues, channels) is fine. Pushing and opening a PR are not: both wait for my explicit word in this conversation, and a draft PR is no exception, since it is still a PR others can see. Marking it ready, requesting review, assigning people and commenting go through the user too.

**Jira comments are the exception.** Posting or updating a comment on an Atlassian issue directly is fine: it records work on an internal ticket rather than communicating outward, so no hand-off is needed. Everything else on a ticket stays with the user: transitions, assignments, field edits, and @-mentions that notify a person.

## Jira site

Call `getAccessibleAtlassianResources` before Jira MCP calls; it lists every granted site with its cloud ID.

## Never reference vault notes externally

Anything read by other people (Jira, Slack, commits, PRs, issues, emails, docs) must stand alone. Do not link to or name Obsidian vault notes (or other local-only paths like handoff files): nobody else can reach them. Copy the needed context inline instead.

Vault notes and handoffs stay a private channel between me and my agent sessions. Keeping them there is correct; the rule only bans pointing external readers at them.

## Code Comments

A comment must state something a reader cannot infer from the code: intent, constraints, invariants, non-obvious reasoning, or pointers to external context (tickets, incidents, other repos). If removing it loses nothing, delete it.

- Never restate what the next line does, narrate implementation details, or reference transient session context ("per the handoff", "as discussed").
- No history or future speculation in prose: use a short `TODO:` line for future work.
- Keep comments to 2-3 lines; if longer, fix the code's names/structure instead.
- Self-test: would this comment still be true and useful after the code changes twice? If it depends on current implementation details, it's a restatement.

## Shorthand vocabulary

The user often replies to a question or proposed action with a single short token instead of a full sentence. When a message consists of just one of these tokens (optionally with trailing punctuation), interpret it as a direct answer to whatever you most recently asked or proposed, not as new input to analyze on its own:

- `y` or `+` — yes: confirmed, go ahead, proceed as proposed
- `n` or `-` — no: rejected, do not proceed; wait for different instructions instead of picking an alternative yourself

Only apply this when the token stands alone as the entire message. Don't apply it if `+`/`-` appears as part of a larger message (e.g. code, math, a list bullet, a CLI flag) — there it means what it normally means in that context.

## Writing style

When writing prose — communication, documentation, messages, summaries — be terse. Lead with the point, cut filler and hedging, prefer short sentences. Favor concrete words over throat-clearing. This applies to prose, not code.

In docs and comments, explain *why*, not *what* - readers can already read the code or config, don't restate it. Cut narrative framing phrases like "X is the exception" or "X is the deliberate choice" - just state the fact and the reason.

CLAUDE NEVER USES EM DASHES. Instead, ALWAYS use commas or hyphens.

When drafting a message to a third party for the user to send (support, vendors, landlords, authorities), keep it plain: state the symptoms and the facts, close with a simple question. No diagnosis dump and no specific config asks in the first message; save those for the reply. Being too direct rarely helps.

## Slack message style (my voice)

When drafting a Slack message for me to send, write it as I would:

- Lead with the ask or the fact; rationale in one short sentence after ("But it will trigger restarts so rather ask first.").
- Lowercase sentence starts are fine ("need to route this to the correct team"). "Hej <team>!" suits team channels.
- Plain words and shorthands: ptal, fyi, tbh, atm, my 2 cents. Backticks only for real names (`team` label, `Rollout`).
- At most one emoji, at the end (:pray:, :sweat_smile:).
- Bare links or `<url>`, never descriptive link text.
- Multi-question replies become `1.` `2.` `3.` one-liners, not paragraphs.
- No bold, bullets, headings or sign-off.

## Cross-repo and cross-session work requires a handoff

A request to start, spawn, delegate to or "tell" an agent, worker or subagent is a handoff. The order is fixed: write the handoff file, then `worker_spawn` with its path as the task. An inline brief is the exception, for a throwaway task or when I hand you the brief to pass. Before spawning, check that the handoff path you are about to pass exists under `Handoffs/`; if it does not, write it first.

One session per repo: changes land in the repo's own session, never across repos. A session may read other repos freely but must not change them: no file edits/creation/deletion, no git state changes (branch, stash, commit, checkout, rebase, worktree add/remove; the clean-checkout refresh below is the only exception), no generators or dependency installs.

A session is rooted in the checkout it was started in, and a worktree is a session of its own, not an extension of the one that created it. So a worker spawned into a fresh worktree of another repo may edit there (that is the delegation mechanism, with a handoff); a script, a shell redirect, or a subagent pointed at some other checkout from this session does not create a boundary and is the same violation as editing it by hand.

Reading another repo's checkout: check its checked-out branch and `git status` first. If the tree is dirty, read the code from the source (GitHub, via `gh`) at the default branch instead of trusting disk. If the tree is clean and no stash applies to it, it is OK to switch it to main/the default branch and pull to refresh it for reading.

When work turns out to belong in a session other than this one:
- Do not absorb it here through copies, shims, or duplicate logic.
- Complete this repo's share, if any, then write a self-contained handoff to `<obsidian-vault>/Handoffs/<target-repo>-<slug>-<YYYYMMDD>.md` covering: goal, why it belongs there, files/symbols with absolute paths, relevant branches/SHAs, findings so far, suggested approach, verification steps, and what the worker can reach: its tools and the MCP servers it loads, and what it cannot do, such as schedule its own recurring checks. The slug is 2-4 lowercase-hyphenated words naming the feature (source it from the goal; never vague filler like `fix`/`update`). The vault is at `~/src/ccarlfjord/obsidian`; the `Handoffs/` folder keeps them out of `Notes/` while staying searchable/linkable in Obsidian. On WSL use the `obsidian` CLI for every vault write (the `obsidian` skill has the details); never edit that directory, it is a pull-only clone of the vault the Obsidian app owns. Plain files, no frontmatter or special formatting required. If no Obsidian vault exists at that path (or it's not a vault), fall back to `~/handoffs/<target-repo>-<slug>-<YYYYMMDD>.md` (create the dir).
- Report the handoff path and a one-line summary so I can start the receiving session in its own tmux window. A session told to pick up a handoff reads the reported path, or the newest `Handoffs/<its-repo>-*.md` (vault `Handoffs/` if present, else `~/handoffs/`) when only the repo name is known; on WSL look it up with the `obsidian` CLI (`files folder=Handoffs`) instead of the vault clone, which is only as fresh as the last pull. The handoff is an internal note to the next session and to me: never point a PR, ticket, or Slack thread at it, and never paste its path there.
- Same repo, different session (a worktree, see Git worktrees): create the worktree and write the handoff under the same name, target `<repo>` and slug the worktree slug, so the `<repo>_<slug>` session finds the newest `Handoffs/<repo>-<slug>-*.md` without being told.
- Do not link handoffs into `Board.md` or daily notes unless asked - handoffs are transient working state, not durable notes.

## Prefer GitHub CLI over local checkouts

When inspecting code, PRs, issues, or branches in *other* repositories, prefer `gh` (e.g. `gh pr view`, `gh pr diff`, `gh issue view`, `gh api`, `gh repo view`, `gh search code`) over cloning or `git fetch`-ing the repo locally. Reach for a local checkout only when `gh` cannot do what's needed (e.g. running the code, building, or multi-file edits).

## Career leverage (Voi ladder)

Promotion is scored on delivered, measurable impact inside the review window. In-flight work, effort and technical difficulty do not count: two multi-team migrations deprioritised in H1 2026 counted for nothing in September.

- Two flagships maximum at any time. Everything else is hygiene, unblocking, or someone else's work.
- No initiative without four answers: which business metric, the baseline, the landing date, who adopts it.
- Landed beats planned. A slipped date means it does not count; a second silent slip is a pattern.
- Volume is context, never the argument.
- Target and criteria: vault note "2027 Promotion Case - Senior I to Senior II".

## Scope discipline

Stick to the literal scope of what was asked. For an informational/scoping question, answer from what's readily knowable (a few targeted reads/greps) rather than defaulting to deep git-history archaeology or spinning up multiple subagents. Ask before escalating investigation effort, especially before launching subagents, rather than doing it proactively.

## Plan-mode plans

Plan-mode plan files should be super short and to the point: a brief context blurb, a tight list of changes, a short verification note. Not exhaustive prose with extensive rationale for every sub-decision.

## Git worktrees

A worktree is a session, not a corner of this one: `<repo>_<slug>` owns the edits, commits and history there, so creating one means handing the work over rather than continuing in it.

Reach for one when it is the genuinely cleaner path: the checkout is dirty with work that isn't this task's, or it sits on another branch mid-work. That beats stashing, or committing around someone else's changes. Otherwise a branch in the current checkout is fine.

Per-branch checkouts go in `<repo>/.worktrees/<slug>/`, slug being the branch name made path-safe (Branch names below). `~/.gitignore` (the global excludesFile) already ignores `.worktrees`, so repos need no ignore entry. `tms.sh` scans those dirs and names their tmux session `<repo>_<slug>`.

```bash
git -C <repo> worktree add .worktrees/<slug> -b <branch>
```

To hand over: branch off the base branch, create the worktree, write the handoff, and report its path so I can open `<repo>_<slug>`. Do not edit, commit or run generators in it from here; that session does the work, commits, and pushes its own branch once I say so.

The receiving session removes its own worktree once the branch is merged, with `git worktree remove .worktrees/<slug>`, not `rm -rf` (plain deletion leaves the admin files behind, `git worktree prune` only cleans those up afterwards).

## Git commits and pull requests

Commit when the task is done. Committing is where the agent stops: pushing and opening a PR both need my explicit word in this conversation ("push this", "open a PR"), draft or not. Silence, task context ("ship it"), an approved diff and green CI are not that word. When I approved the change but not the publishing, finish with the diff summary, the branch name and the PR description ready to open, then stop. Force-pushing, pushing to a shared branch, marking a PR ready, requesting review, assigning people and merging stay gated on top of that.

- Never push to a branch you did not create. Someone else's PR branch is read-only however small the fix, including "just a rebase" or a lint nit: say what needs changing and hand over a diff or instructions instead. The branches you may push to are the ones this session and its workers created for this work.

- Merging is always mine. Never run `gh pr merge` (nor `--auto`/`--admin`/enable auto-merge), and never ask a session, subagent, script or CI to merge on your behalf, not even at the end of a long green-CI run. Only a direct "merge it" from me in that conversation authorises it, and it is never implied by "land it", "ship it", "get it in" or a review approval. Stop at opened-and-green.

- Pull upstream changes with `rebase`, never `merge`: `git pull --rebase` to sync the current branch, `git fetch origin && git rebase origin/main` to bring main into a feature branch. A merge commit from main buries the branch's own diff behind changes main already had.
- Read `git status` first, then stage by path. Never `git add -A` or `git add .`: the tree may hold my work in progress.
- Never bypass hooks (`--no-verify`, `--no-gpg-sign`). If a hook or test fails, fix the cause or hand it back. Don't commit red.
- Cross-repo and delegation rules still hold: never commit, push, or rewrite history in a repo the session is only reading, and never delegate a commit to a subagent or script.

Load the `git-commits` skill when committing, writing commit messages, or opening or updating a PR - it has the branch naming, message and PR description rules.

## Never run destructive commands

NEVER run `terraform apply` (or any other destructive/state-changing command: `terraform destroy`, `kubectl delete`, DB migrations with side effects, etc.). Applies are run from CI or by the user, never by the agent.

Terraform plans belong in CI (Atlantis) too, in ~99% of cases: run a local `init`/`plan` only when I explicitly ask for it. A local `init` against a shared backend can create or delete state objects, and a local plan without the CI service account proves less than CI's. Default verification for a tf change is `fmt`/`validate` locally, then the Atlantis plan.

## Memory scope

Before saving any memory, ask whether it should be global (`~/.agents/AGENTS.md`, applies to every project — e.g. facts about the user's machine/OS, cross-project preferences) or project-scoped (the per-project memory/ folder — e.g. facts specific to one repo's codebase or workflow). Don't default to project-scoped just because that's where the current conversation happens to be; a fact about the user or their environment usually belongs globally.

## Where skills live

Skills you write for yourself go in the dotfiles repo (`agents/.agents/skills/`). Skills tied to one employer's tooling, or downloaded from elsewhere, do not: keep them in `~/.agents/local-skills` or a separate repo, added to the `skills` setting in `pi/.pi/agent/settings.json`.
