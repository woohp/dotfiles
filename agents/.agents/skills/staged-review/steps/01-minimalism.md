# Step 1: Minimalism

**Applies when:** always.

Look for complexity the task doesn't need, in production code and tests alike. Call it slop when
it is, and name what it costs.

- **Speculative surface.** Functions, parameters, columns, indexes or constraints that nothing
  uses. Trace actual callers across aliases and the stack before calling something unused.
- **Indirection.** Wrappers and re-export modules that add no behavior or useful boundary, and
  layers with one caller.
- **Duplication.** The same rule written twice, for example a timeout in two languages or two
  near-identical queries in one file.
- **Disproportionate handling.** Machinery for a rare local race, defensive clauses for inputs no
  caller supplies, validation of states the types already rule out, or options repeating defaults.
- **Docs that restate the code.** Prose copies of constraints, signatures or SQL that will drift.
- **Scope creep.** Cleanup or features unrelated to the PR's purpose.
- **Tests.** Setup that buries a simple case, and production functions that exist only for tests,
  other than a deliberate pure seam such as a parser tested without its external command.

Before proposing a cut, check which behavior must stay. If a requirement is unclear, say so. Don't
suggest cosmetic churn that trades clarity for fewer lines, and don't propose an abstraction that
adds more than it removes.
