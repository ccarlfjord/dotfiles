---
name: code-comments
description: >
  Apply the house comment rules when writing or editing any code comment, and when
  reviewing a diff, PR, or a subagent/worker's changes for comments before committing
  or reporting done. Use whenever you're writing or reviewing code in any way, or
  asked to add, tighten, or clean up comments.
---

# Code comments

A comment must state something a reader cannot infer from the code: intent,
constraints, invariants, non-obvious reasoning, or pointers to external context
(tickets, incidents, other repos). If removing it loses nothing, delete it.

- Never restate what the next line does, narrate implementation details, or reference
  transient session context ("per the handoff", "as discussed").
- No history or future speculation in prose; use a short `TODO:` line for future work.
- Keep comments to 2-3 lines; if longer, fix the code's names/structure instead.
- Self-test: would this comment still be true and useful after the code changes twice?
  If it depends on current implementation details, it's a restatement.

## Reviewing a diff

For every comment in the diff (existing or added), check:

1. Does it say something the code cannot - intent, constraint, invariant, non-obvious
   reasoning, or external pointer? If not, delete it.
2. Is it 2-3 lines? If longer, the fix is in the code's names/structure, not the comment.
3. Does it pass the self-test - still true and useful after the code changes twice?
4. Any history, future speculation, or session-context references? Rewrite to a `TODO:`
   line or delete.
