---
name: self-improvement
description: >
  Record a reusable gotcha after a tool, MCP server or codemode error cost real
  debugging time, so the next session doesn't repeat it. Triggered either by the
  task ("document this error", "capture what we learned") or by the self-improve
  nudge the pi extension injects after a tool error. Not for errors the fix of
  which was obvious (typo, missing arg) and not for incident-specific debugging
  (that's the incidents/debug skills).
---

# Self-improvement

A gotcha is knowledge about a tool, MCP server, skill or workflow that cost more
than one failed attempt to learn and would help a future session. Examples: an
MCP tool parameter that must be formatted differently than it reads, a codemode
trap (stale bundle, missing await), a datasource that silently returns empty
instead of erroring.

If the error was obvious in hindsight (typo, wrong path, missing argument) or
one-off, do nothing: don't write noise.

## Where to record it

1. Check the skill list for one that already owns the subject area (for example
   `pi-codemode` owns codemode/pi-extension traps, `telemetry` owns datasource
   quirks). If it exists, append the gotcha there under its gotchas/traps
   section, or start one if the skill has none.
2. If no skill owns the area, create a new skill directory next to the others
   (`~/.agents/skills/<name>/SKILL.md`, which is `~/src/dotfiles/agents/.agents/skills`
   via stow). Give it a description that will make a future session load it when
   working in that area, plus the gotcha.

## How to write it

- One gotcha per bullet: what fails, the observed symptom, the fix or workaround.
- Quote the literal error message - future sessions match on the exact text, and a
  paraphrase won't match.
- Say why, not just what (see the code-comments rules).
- Keep the existing skill's voice and structure; don't restructure the file.
- Never include session-only context (ticket numbers, links to vault notes).
- If the gotcha is already documented somewhere but still recurred, don't add a
  duplicate: sharpen the existing entry (usually by adding the literal error text,
  or by explaining why the error points somewhere unhelpful) so it actually gets
  matched next time.

## After recording

`/reload` is not needed for skills (they are read on load), but mention in one
line what you recorded and where, so the user can veto it.
