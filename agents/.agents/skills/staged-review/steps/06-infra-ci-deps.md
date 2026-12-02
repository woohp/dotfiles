# Step 6: Infra, CI and dependencies

**Applies when:** the change touches dependencies or lockfiles, Dockerfiles or build files, CI
workflows, infrastructure as code, deployment manifests or runtime config and environment
variables. Apply each section only when the change touches its files.

## Dependencies

- **Lockfiles.** Manifest edits update the lockfile without unrelated transitive upgrades, and
  builds verify it, for example `uv sync --locked`, `pnpm install --frozen-lockfile` or `npm ci`.
  Use `uv sync --frozen` only in a Docker deps-only layer before copying the project.
- **Dependency groups.** Dev, test and build tools stay out of runtime deps, and runtime imports
  stay out of dev deps.
- **Weight and duplication.** Heavy or unmaintained packages added for a small job, or a second
  library duplicating one the repo already uses.
- **Version bounds.** Floating wildcards in app configs, or overly tight pins in shared libraries
  that break downstream resolution.

## Containers and builds

- **Layer cache order.** Copy manifests and install dependencies before `COPY . .`, so code edits
  don't bust the dependency cache.
- **Lean runtime image.** Multi-stage builds and `.dockerignore` keep compilers, dev deps, caches,
  `.git` and test fixtures out of the final image.
- **Pinned inputs.** Base images pinned off `:latest`, and downloaded tools verified by checksum
  rather than piped straight into a shell.

## CI workflows

- **Caching and gating.** Cache dependencies, run independent checks in parallel, and gate slow
  jobs behind cheap ones. Don't put path filters on required checks, or skipped checks block PRs.
- **Concurrency and timeouts.** PR workflows cancel stale runs on new pushes, while main-branch
  and deploy workflows don't. Jobs set a timeout, for example `timeout-minutes` in GitHub Actions.
- **Action refs.** Third-party actions pinned off branch refs such as `@main`. Follow the repo's
  convention on version tags versus full commit SHAs.
- **Environment parity.** CI, Dockerfiles and local version files match runtime versions and run
  the same build and test commands.

## Config and deploy safety

- **Environment variables.** New env vars wired into deploy manifests and example env files, and
  validated at startup rather than failing mid-request or falling back to a dev default in prod.
- **Destructive infra changes.** IaC edits that replace or delete stateful resources such as
  databases, buckets, queues or DNS, including renames without a state move such as a Terraform
  `moved` block.
- **Runtime guardrails.** Healthchecks, resource or concurrency limits where expected, an
  exec-form entrypoint so shutdown signals reach the app, and config or cache changes safe during
  a rolling deploy.

This lens owns dependencies the PR adds; client-bundle impact belongs to the performance lens.
Security and exposure, including in CI and infrastructure, belong to the security lens, and
database migrations belong to the database lens. Flag what breaks deploys, wastes every build or
creates drift; skip speed polish on rarely run jobs or image size for internal tools.
