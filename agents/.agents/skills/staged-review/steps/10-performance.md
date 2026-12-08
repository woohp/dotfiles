# Step 10: Performance

**Applies when:** the change touches code, queries or UI. The database checks apply when the change
alters query count, query shape, indexes or transaction scope; the frontend checks apply when the
change touches UI components, pages, layouts, styles or client state.

## Code

- **Data structures.** Membership tests on a list or array where a set or map belongs, repeated
  scans to find one item, and a queue that removes from the front of an array where a deque
  belongs, for example `list.pop(0)` in Python.
- **Algorithms.** Repeated scans of the same data that a lookup table, sort, join or batch
  operation would avoid.
- **The right tool.** Row-by-row code over arrays or tables that a vectorized library would do in
  one call, for example NumPy, Polars or DuckDB in Python.
- **Repeated work.** Recompiling, reparsing or refetching inside a loop what could be done once
  before it.
- **Memory.** Loading a whole file or result set when streaming or batching would do.
- **I/O.** Sequential network or file calls that could run concurrently, calls made inside a loop,
  external calls without timeouts, and unclosed streams or connections. Missing timeouts and
  leaked connections belong here because they fail under load; rank them by that failure, not by
  speed.

## Database

- **N+1.** A query per item inside a loop, including a new loop in a caller around an unchanged
  query.
- **Index fit.** Leading columns match the filters, usually the tenant or client first. `DESC` on
  a single-column sort buys nothing. Judge each index against the query cost it saves and the
  write load it adds. A small table may need none.
- **Round trips.** Statements per request or per action, and whether an extra query re-reads a
  row the caller already loaded.
- **Transactions.** Held open across network or file I/O.

Migration locks, scans and rewrites belong to the database lens.

## Frontend

- **Waterfalls.** Client requests chained sequentially across renders that could fetch in parallel
  or start earlier.
- **Bundle size.** Non-tree-shakeable imports, or server-only code pulled into client bundles,
  including a client boundary placed higher than it needs to be. Whether a newly added dependency
  belongs in the repo belongs to the infra, CI and dependencies lens.
- **Rendering.** Large lists rendered without virtualization, and unstable values or context
  causing hot-path re-render churn. Don't ask for memoization where rendering is already cheap.

Report the expected data size and how often the path runs. If you don't know them, state your
assumptions and the point at which the cost would start to matter. Don't flag what only matters
at a scale the project won't reach.
