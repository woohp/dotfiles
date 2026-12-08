---
name: staged-review
description: Review a PR or diff one lens at a time, reading each lens's instructions only when its turn comes. Use when asked for a staged, multi-lens or full quality review of a PR.
---

# Staged review

Review the change one lens at a time. Each lens lives in its own file under `steps/`. Open each
step file only when its step starts, so later lenses don't color earlier ones.

Every agent harness has this skill. When delegating a whole review, name `staged-review` and give
the review scope. Don't paste the skill's text.

Before launching step subagents, scope the diff and decide which lenses apply using "The steps"
below. Skip any lens that clearly has nothing to review and append `## Step N: <name>` and
`skipped: <reason>` to the main findings file, as in "For steps 1 to 14". When borderline, launch
it and let the step decide after reading its file. Delegated steps and any fresh-perspective worker
can run in parallel; wait for all of them before step 15, which reads the main findings file, every
step's findings file and any fresh-perspective sketch.

- **If your harness can fork the current session** (for example `subagent fork` in Pi, or native
  fork in Claude Code): do "Before the first step" once and write the PR brief to the main findings
  file, then fork the applicable steps in one batch so they snapshot the same prep prefix and
  prompt cache without seeing each other's prompts. Give each fork its step number and its own
  findings file, and tell it to skip prep, run only that step, write only to its own findings file,
  and stop without forking or moving on. Run step 15 in the prep session (resuming it if prep ran in
  a worker) once all forks finish.
- **Otherwise:** the launching agent creates the main findings file, records skips and any
  fresh-perspective path there, and runs step 15 after doing its own prep. For each applicable step,
  name `staged-review` and give the review scope, the step number, and a findings file of its own;
  that subagent does the prep, runs that step into the file it was given, and stops.
- **Fresh perspective (optional, needs subagents):** when the PR makes nontrivial design choices,
  such as a new data model, subsystem, flow or major refactor, launch one fresh, unforked subagent
  in parallel with the lens steps to avoid anchoring on the PR's code. Don't name `staged-review`
  to it.
  - **Brief:** write a solution-free problem brief from the PR description and ticket before reading
    the diff when they give enough context. Frame the underlying problem, constraints (including what
    later work needs, without naming PRs) and non-goals; omit PR numbers, branch names and mechanisms
    from the diff. Give it the base commit SHA and a neutral temp output path outside the review
    findings directory, and record that path in the main findings file.
  - **Task:** question the premise first (whether the base codebase already solves this, whether it
    papers over a root cause better fixed directly, or whether a drastically simpler move beats
    building new machinery). Raise "don't build it" only on concrete grounds from the codebase or
    brief, not generic skepticism. Sketch the best high-level approach regardless (data model,
    boundaries, flow and key tradeoffs, about a page, no code).
  - **Isolation:** work strictly against that base commit. Read `AGENTS.md` and the modules directly
    around the problem area at that commit, and search that commit (for example with `git grep` at
    the base SHA) for existing solutions. Never inspect PRs, branches, working-tree changes, `gh`,
    `jj`, or git history past that commit.

Review the risks each lens names, including migration safety and security. Record any other bug
you notice, but leave a general correctness pass to a separate review, for example `/code-review`
in Claude Code.

## Before the first step

Read the change and its context. Record no findings yet.

- The PR description, any linked ticket and the diff. Scope the diff first, for example with
  `git diff --stat -M`, instead of reading it blindly. On a large change, read enough to
  understand the shape and leave detailed hunks to the lenses that need them; note any unread
  areas in the findings file.
- The code around each change: callers, callees, and the existing patterns it should follow.
- The stack. Find the PR's base and any PRs based on its branch, for example with
  `gh pr list --base <head branch>` on GitHub. Something that looks unused here may be used
  further up.
- Other open PRs that touch the same files, migrations above all. Two migrations off the same
  revision, or two PRs reworking the same table, conflict.
- The project's written guidance: the repo's own `AGENTS.md`, `CLAUDE.md`, contributing guide,
  and any skills they name for tests, prose or reviews, not your personal ones. Where a project
  guide differs from a lens, the project's guide wins.

Then write a few lines at the top of the findings file on what the PR is for and what behavior it
has to keep. Removing required behavior is not a simplification.

## The findings file

Before the first step, create a temp file outside the repo checkout, unless you were given one.
Every step appends to it (or to its own file when delegated in parallel), and step 15 builds the
review from all of them.

Each finding has:

- the location, as `path:line` on the PR head
- the problem and what it costs to keep
- a concrete fix
- the step that found it
- confidence: confirmed, or plausible with what would settle it

Check each finding against the code and the stack before appending it. To revise or withdraw an
earlier finding, append a note that names its step and location, and leave the original entry as
it is.

## The steps

1. `steps/01-minimalism.md`: always
2. `steps/02-existing-tools.md`: new parsing, querying, numeric, validation or helper logic
3. `steps/03-database.md`: migrations, ORM models, schema files or SQL
4. `steps/04-frontend.md`: UI components, pages, layouts, styles or client state
5. `steps/05-data-ml.md`: data pipelines, feature work, modeling, training, eval or local inference
6. `steps/06-infra-ci-deps.md`: dependencies, Dockerfiles, CI workflows, IaC, deploys or env config
7. `steps/07-readability.md`: any code change
8. `steps/08-idioms.md`: any code change
9. `steps/09-abstractions.md`: classes, interfaces, boundaries, shared state or repeated facts
10. `steps/10-performance.md`: any code, query or UI change
11. `steps/11-tests.md`: tests or behavior changes
12. `steps/12-security.md`: auth, logging, errors, input, secrets, files, user data, CI, IaC or Dockerfiles
13. `steps/13-docs.md`: always
14. `steps/14-conventions.md`: repos with written guidance
15. `steps/15-integrate.md`: always, after step 14

For steps 1 to 14:

1. Read the step file.
2. Check its "Applies when" line. If the change gives it nothing to review, append
   `## Step N: <name>` and `skipped: <reason>` to the findings file, and go to the next step.
3. Review through that lens only. If you notice an issue another lens covers, or another bug,
   record a short note for integration and don't investigate it under this lens.
4. Append a `## Step N: <name>` section with every finding from this step, or `no findings`. That's
   a normal result; don't stretch to fill a section. Also note anything unusual you checked and found
   fine, where a reader would otherwise wonder.
5. Write the section before opening the next step file.

## Output

After step 14, open step 15 and follow it. Present nothing before then.
