# Step 11: Tests

**Applies when:** the change adds or changes tests, or changes behavior.

A test earns its place when it guards one of these:

- **A decision.** A rule someone chose that a plausible edit would undo, such as an access check,
  a threshold or an ordering.
- **A contract.** Behavior a caller or another reader relies on, such as a file format, a
  response shape or a public function's result.
- **A bug that happened.** Something that broke, tested with the input that broke it where
  practical.

Also cover the important happy paths of changed behavior.

Then check:

- **Missing tests.** Changed behavior or a fixed regression without a test that would catch it
  coming back.
- **Tests to cut.** Tests that restate the code, pad the count, chase exhaustive low-value
  permutations for coverage, or assert things the code can't do. One test for the rule, not one
  per input class. Don't cut tests of stored-data boundaries or distinct races just because they
  look similar.
- **Granularity.** Tiny tests that repeat the same setup to check one field or closely related
  property each where one cohesive test or table fits better, and kitchen-sink tests that cram
  unrelated behaviors together so a failure hides what broke.
- **Mocks.** Mocking internal collaborators so the test only proves mock calls, mocking what can
  run for real cheaply such as pure helpers, temp directories or a test database instead of
  reserving mocks for external boundaries such as third-party APIs or clocks, and hardcoded fakes
  whose shape drifts from the real dependency.
- **Test level.** Full-stack tests for pure logic that belongs in a unit test, and heavily mocked
  unit tests for query or routing glue that needs a real integration test.
- **Assertions.** Assert outcomes, not implementation details. Flag brittle or redundant
  assertions, weak checks that only assert no error or non-null, assertions on return values no
  caller uses, raw-HTML matches where a selector works, and expected values recomputed with the
  same logic as the code under test.
- **Fixtures and isolation.** Smallest reproducible set with deterministic data, not random
  values, no fixture defaults that hide what a test depends on, and no reliance on wall-clock
  sleeps, test order, shared mutable state or live network. Share a contract fixture when
  independent readers must agree on the same input and output.

Test readability belongs to the readability lens; this lens decides whether to merge or split
cases, while framework syntax such as parametrization belongs to the idioms lens. If the project
has its own test guide or skill, often named in `AGENTS.md`, apply it as well.
