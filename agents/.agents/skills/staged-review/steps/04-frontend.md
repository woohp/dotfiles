# Step 4: Frontend

**Applies when:** the change touches UI components, pages, layouts, styles or client state.

Look for DOM, styling and client-state slop.

- **DOM and layout.** Unnecessary wrapper `<div>`s and deep nesting, fixed pixel sizes or magic
  offsets where flex or grid belongs, and layouts that break on long text or narrow viewports.
- **Styling and classes.** Redundant or conflicting utility classes, arbitrary magic values where
  the theme scale exists, hand-rolled CSS that duplicates existing utilities, and class names
  built at runtime, such as `` `bg-${color}-500` `` in Tailwind, that the compiler won't generate.
- **Component reuse.** Hand-rolled UI primitives where the project's component library already has
  one, and excessive styling overrides on component-library defaults that serve no concrete layout
  or interaction need.
- **Routes and URLs.** Page paths that break the app's existing route hierarchy, and shareable
  view state such as filters, tabs or pagination trapped in local state instead of the URL.
- **Client state and async.** Derived state synced in effects instead of computed, duplicated
  sources of truth across URL, server cache and local state, out-of-order fetch races or missing
  cleanup on unmount, and missing loading, empty, error or pending states where the interaction
  needs them.
- **Rendering correctness.** Array-index or unstable `key`s on lists that reorder or mutate, and
  hydration mismatches from nondeterministic values such as `Date.now()`, random numbers or locale
  in server-rendered output.

Request waterfalls, bundle bloat and hot-path re-renders belong to the performance lens, and
backend HTTP API routes belong to the idioms lens. Skip styling choices the design system or
linter already allows.
