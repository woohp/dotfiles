# Step 8: Language and library idioms

**Applies when:** the change touches code, once for each language and major library in the diff.

Flag departures from the conventions of the language, its libraries and its tools when they make
the code harder to understand or maintain. Check the project's configuration before calling
something a violation: the language version, the test runner's mode, linter rules, plugins.
Newer syntax that the configured version allows is not a violation.

- **Language.** The language's standard naming, for example an `Error` suffix on exception
  classes in Python. Durations as the language's duration type, not millisecond integers carried
  over from another language, for example `timedelta` in Python.
- **Data access.** Raw SQL against mapped models where the query builder can express the query
  and would give typed results or checked column names. Upserts that swallow every conflict
  without saying which ones they expect.
- **HTTP and routes.** State-changing `GET` endpoints, verb-stuffed paths for plain CRUD such as
  `POST /deleteProject` where resource paths and HTTP methods fit better, status codes that
  mislead callers such as `200` on error or `500` on invalid input, and route naming or nesting
  inconsistent with the service's existing endpoints. Action endpoints such as
  `POST /invoices/:id/send` are fine when an operation isn't cleanly CRUD.
- **Error handling and logging.** Broad catches that swallow errors or hide bugs, and caught
  errors reported without the error, against the way the library intends.
- **Tests.** The framework's own features, for example table-driven cases with
  `pytest.mark.parametrize` or Vitest's `test.each` instead of a loop over cases in one test.
- **Tool conventions.** Migration helpers versus raw SQL, matching the project's existing
  migrations.
