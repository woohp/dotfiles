# Step 13: Docs and comments

**Applies when:** always.

Look for prose that's wrong, stale or hard to scan, and code commented at the wrong level.

- **Wrong or stale.** Comments, docstrings, examples or docs that disagree with what the code
  actually does, including flags, defaults, types, return values, or existing README, `AGENTS.md`
  and doc sections that weren't updated for changed behavior.
- **Missing.** New commands, config, env vars, public APIs or operational steps left undocumented
  where the repo documents their peers.
- **Right level of comments.** Over-commented code that narrates obvious steps, adds section
  banners, repeats typed signatures or writes prose copies of constraints or SQL that will drift.
  Under-commented code that leaves non-obvious invariants, workarounds, magic values, ordering
  constraints or deliberate omissions unexplained where a reader would pause or undo them.
  Prefer a clearer name over a comment when a name would remove the need for one.
- **Conciseness and readability.** Padded, generic or stiff prose, walls of text where a short
  sentence or concrete example is clearer, and key points buried under preamble.
- **Agent guidance hygiene.** Edits to `AGENTS.md` or `CLAUDE.md` that add transient PR status or
  facts easy to read from the code instead of durable, non-obvious guidance.

Repo-specific prose rules, including PR descriptions and commit messages, belong to the project
conventions lens. Don't ask for comments or docstrings on self-explanatory code, and skip minor
phrasing preferences when the prose is already clear and accurate.
