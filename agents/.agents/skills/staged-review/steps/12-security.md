# Step 12: Security and data handling

**Applies when:** the change touches authentication or permissions, logging, error messages,
external input, secrets, files, user or client data, CI workflows, infrastructure as code or
Dockerfiles.

- **Authorization.** New actions, routes and service calls check who is calling, and whether
  they may touch the specific record or tenant, not just whether their role allows the action.
- **Untrusted input.** Validated where it enters, such as request bodies, uploads or other
  services' responses. Don't repeat checks that parsing or the type system already guarantees.
- **Data in the wrong place.** Personal or client data in logs, telemetry, exception messages,
  client bundles, test fixtures or committed files.
- **Secrets.** Keys, tokens or connection strings in code, config, fixtures or image layers, for
  example passed through Dockerfile `ARG` or `ENV` instead of build secret mounts.
- **Injection.** SQL, shell commands and HTML treat untrusted values as data, through parameters
  or escaping; file paths and server-fetched URLs are constrained against traversal and SSRF.
  Strings built only from constants are fine.
- **Infrastructure and CI exposure.** Cloud or workflow permissions broader than the job needs,
  such as wildcard IAM actions, public buckets or open ingress. Workflows that run PR code with
  secrets, for example `pull_request_target` in GitHub Actions, and untrusted event fields
  interpolated into shell steps.

Apply the project's written data rules too. `AGENTS.md` often states what may never be
committed or sent where.
