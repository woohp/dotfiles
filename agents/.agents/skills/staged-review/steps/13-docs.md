# Step 13: Docs and comments

**Applies when:** always.

Keep prose accurate, current, concise and easy for a human to scan, and check that code is
commented at the right level.

- **Stale or missing updates.** Changed behavior, commands, config, public APIs or operational
  steps where the README, docs, `AGENTS.md`, docstrings or nearby comments weren't updated and
  now contradict the code.
- **Accuracy.** Comments, docstrings, examples or docs that disagree with what the code actually
  does, including flags, defaults, types or return values.
- **Right level of comments.** Over-commented code that narrates obvious steps, adds section
  banners, repeats typed signatures or writes prose copies of constraints or SQL that will drift.
  Under-commented code that leaves non-obvious invariants, workarounds, magic values, ordering
  constraints or deliberate omissions unexplained where a reader would pause or undo them.
  Prefer a clearer name over a comment when a name would remove the need for one.
- **Conciseness and readability.** Padded, generic or stiff prose, walls of text where a short
  sentence or concrete example is clearer, and key points buried under preamble.
- **Agent guidance hygiene.** Edits to `AGENTS.md` or `CLAUDE.md` that add transient PR status,
  file listings or facts easy to read from the code instead of durable, non-obvious guidance.

Repo-specific prose or comment rules belong to the project conventions lens. Don't ask for
comments or docstrings on self-explanatory code, and skip minor phrasing preferences when the
prose is already clear and accurate.
