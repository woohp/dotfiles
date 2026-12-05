---
name: subagents
description: Launch, fork, steer, coordinate, inspect, and resume independent Pi workers with the subagent CLI.
---

# Subagents

Use the `subagent` CLI for delegated Pi workers. It manages stable Pi sessions, detached background turns, per-turn output and completion markers, and follow-up turns.

## Typical workflow

```bash
subagent launch reviewer <<'EOF'
Review the parser for correctness problems. Do not modify files. Report concrete findings with file references.
EOF

subagent wait-any reviewer

subagent resume reviewer <<'EOF'
Reread the relevant files and reconsider your findings given this new information: ...
EOF

subagent wait-any reviewer
```

`launch`, `fork`, and `resume` return immediately. Only `wait-any` and `wait-all` block, and they print each completion's output, so no separate `output` call is needed.

No run needs to be created or carried between bash calls. Workers are automatically scoped to the parent agent's `PI_SESSION_ID`.

## Rules

* Give each worker a unique name within the parent Pi session, using letters, digits, `_`, and `-`. A name cannot be reused.
* Use `launch-next PREFIX` or `fork-next PREFIX` when numbered names must remain unique across branches or compacted history; use the worker name it prints.
* Never run two turns against the same worker simultaneously.
* Consume a worker's current completion before resuming it.
* Use `subagent steer WORKER` only while a worker is running; for completed turns, consume and use `resume`.
* Always pass the intended worker names to `wait-any` or `wait-all`; the caller owns the wait set.
* Prefer `subagent resume WORKER` for follow-ups. Do not look up session IDs manually or use `pi -c`.
* Launch independent workers before waiting for them.
* Do not block while the parent still has useful independent work. In interactive Pi, run long waits with `bash` `background: true`; the wait's output arrives later as a message.
* Tell resumed workers to reread files that may have changed.
* Prefer a few substantial workers over many tiny ones. Usually 2–4 is enough, except when fanning out forked single-pass tasks (such as multi-lens reviews).

## Commands

```text
subagent launch WORKER [--cwd PATH] [--provider NAME] [--model MODEL] [--thinking LEVEL] < PROMPT
subagent launch-next PREFIX [--cwd PATH] [--provider NAME] [--model MODEL] [--thinking LEVEL] < PROMPT
subagent fork WORKER [--from SOURCE_WORKER] [--cwd PATH] [--provider NAME] [--model MODEL] [--thinking LEVEL] < PROMPT
subagent fork-next PREFIX [--from SOURCE_WORKER] [--cwd PATH] [--provider NAME] [--model MODEL] [--thinking LEVEL] < PROMPT
subagent resume WORKER [--provider NAME] [--model MODEL] [--thinking LEVEL] < PROMPT
subagent steer WORKER < MESSAGE
subagent wait-any WORKER...
subagent wait-all WORKER...
subagent output WORKER
subagent exit-code WORKER
subagent status
subagent open WORKER [--parent SESSION_ID]
subagent cancel WORKER
```

## Launch

`launch` reads the prompt from stdin, starts turn 1 in the background, and prints the worker name. Workers inherit the caller's environment.

`--provider`, `--model`, and `--thinking` are passed directly to Pi and accept the same forms as Pi's CLI (`--model PROVIDER/MODEL`, `--model MODEL:LEVEL`, and so on). Pi validates them when the turn starts, so a bad value shows up as a failed turn. When omitted, Pi uses its normal model selection.

For example:

```bash
subagent launch reviewer --model openai-codex/gpt-5.6-luna --thinking xhigh <<'EOF'
Review the implementation and report concrete findings. Do not modify files.
EOF
```

```bash
subagent launch tests <<'EOF'
Inspect the parser tests for important coverage gaps. Do not modify files. Report missing behavioral cases.
EOF

subagent launch design <<'EOF'
Assess whether the parser design can be simplified. Do not modify files. Report only actionable suggestions.
EOF
```

For automatically numbered workers, use `launch-next`:

```bash
worker="$(subagent launch-next reviewer <<'EOF'
Perform an independent peer review of the specified target. Do not modify files.
EOF
)"
```

It atomically chooses the lowest unused numbered name: `reviewer-1`, then `reviewer-2`, and so on. Concurrent branches cannot claim the same name. Always use the exact printed name for waits and resumes.

Workers use the current directory by default. Override it when necessary:

```bash
subagent launch reviewer --cwd /path/to/project <<'EOF'
Review the parser implementation. Do not modify files.
EOF
```

Model and thinking overrides persist in the worker's Pi session for later turns.

A launched child does not inherit the parent's conversation. Give it enough context to work independently:

* objective;
* relevant files or subsystem;
* constraints;
* whether to modify files or only investigate;
* the result the parent needs.

Point workers at repository files instead of copying large amounts of context.

## Fork

`fork` and `fork-next` snapshot a session synchronously and start a new worker from that snapshot, so the worker inherits the conversation history and prompt cache:

```bash
subagent fork lens-1 <<'EOF'
You are a forked worker. Run ONLY step 1 using the prep already in this conversation. Write findings to /tmp/review/step-1.md and stop. Do not fork or launch other workers.
EOF
```

* Without `--from`, `fork` snapshots the current Pi session (`PI_SESSION_FILE`) and trims the in-progress assistant tool-call turn so the child starts cleanly without synthetic tool errors.
* With `--from SOURCE_WORKER`, `fork` snapshots a finished (`completed` or `consumed`) sibling worker and inherits its working directory unless `--cwd` is passed. Prefer launching a clean `prep` worker and forking with `--from prep` when the parent session has large unrelated history or is near compaction, since every turn of every fork re-reads the inherited prefix.
* Start sibling forks in a single bash call (e.g. a loop) so all forks snapshot the exact same prefix and don't see each other's prompts.
* Omitting `--model` and keeping the same `--cwd` inherits the parent's model (and preserved thinking blocks), system prompt, and discovered `AGENTS.md` so prefix-cached providers (Anthropic, Vertex) share the prompt cache across forks. Switching `--model` misses the cache and drops inherited thinking blocks; changing `--cwd` can also miss the cache. On OpenAI/Codex, each fork gets a new session ID (`prompt_cache_key`), so turn-1 shard cache hits are not guaranteed.
* Because a forked child inherits the parent's original instructions and loaded skills, state its narrow role and scope explicitly, tell it where to write output, and tell it to stop without launching or forking further workers. Don't repeat context already in the conversation.

## Wait for completions

Wait commands require the workers they may consume:

```bash
subagent wait-any tests design
```

`wait-any` waits for one selected worker's current turn, atomically moves its `exit` marker to `done`, and prints a `=== WORKER (exit CODE) ===` header followed by that turn's output. It exits with status 1 when every selected completion has already been consumed. To react to one result before the next, call `wait-any` again with the remaining names.

To collect every selected completion in one call:

```bash
subagent wait-all tests design
```

`wait-all` consumes and prints every selected current completion the same way. Workers omitted from the command are never consumed. Redirect to `/dev/null` when only the barrier matters (for example, workers that write results to files); `subagent output WORKER` rereads a turn's output later.

Turns run detached from the caller. Killing a wait at any point is safe, so bound long waits with `timeout`, e.g. `timeout 600 subagent wait-any tests design` (exit status 124 means nothing finished in time). The workers continue; check `subagent status` and wait for the same names again. Do not launch replacements merely because a wait timed out.

Completions remain on disk until consumed, so none are missed. If multiple selected workers finish before the next poll, the directory scan does not guarantee chronological order among those already waiting.

## Steering a running worker

To redirect or add instructions to a worker mid-turn, use `steer`:

```bash
subagent steer reviewer <<'EOF'
Skip the legacy parser; focus only on src/new_parser.ts.
EOF
```

`steer` reads the message from stdin, waits until the running Pi process accepts it, and prints the worker name. If a worker is still starting up (e.g. connecting MCP servers), `steer` waits for startup to finish; bound it with `timeout` (e.g. `timeout 30 subagent steer reviewer <<'EOF' ...`) when needed.

* Delivery follows Pi's steering semantics: the message is queued and delivered after the worker finishes its current assistant turn's tool calls, before the next LLM call—not instantaneously mid-tool.
* A successful `steer` means the message was handed to Pi's steering queue, not that the worker has already acted on it.
* `steer` fails if the worker has already finished (or finishes before accepting it); in that case, consume the completion with `wait-any`/`wait-all` and use `resume`.
* Steering does not increment the turn number or consume completions—keep waiting on the same worker as usual.
* Sequential `steer` calls from one caller stay in order; concurrent callers have no ordering guarantee within the same second.
* Steering messages are passed as literal text without prompt-template or slash-command expansion.

## Follow-up turns

The current turn must be complete and consumed before it can be resumed:

```bash
subagent resume reviewer --model anthropic/claude-fable-5 --thinking high <<'EOF'
Now inspect the tests and determine whether they cover the problems you found.
EOF

subagent wait-any reviewer
```

`resume` restores the same Pi session in its original working directory, returns immediately, and prints the worker name. Pi reconstructs conversation history but not process-local memory, open connections, or handles.

## Status, output, inspection, and cancellation

```bash
subagent status
subagent output reviewer
subagent exit-code reviewer
subagent open reviewer
subagent cancel reviewer
```

`output` and `exit-code` refer to the latest turn. Worker states are:

* `running` - latest turn is active;
* `completed` - latest turn finished but is unconsumed;
* `consumed` - latest completion was claimed by a wait command;
* `lost` - latest turn's process died without recording a completion (e.g. a reboot). Waits never finish for it; `cancel` it, consume the completion, then resume or relaunch.

`cancel` stops the running turn and records a `cancelled` completion (shown in the EXIT column). Consume it with a wait like any other completion.

`open` launches interactive Pi on the worker's session. It is for human inspection, not parent-agent orchestration.

## Storage

State lives outside the project under `${SUBAGENT_STATE_DIR:-~/.pi/agent/subagents}/<PARENT_PI_SESSION_ID>/`. Worker sessions use a separate Pi session directory, so they do not appear in the parent's `/resume` picker.

## Delegation and filesystem safety

Read-only workers can share one working tree. Workers that edit files can be given separate workspaces (jj) or worktrees (git) via `--cwd`.

Good uses include independent reviews, separate subsystem investigations, implementation plus independent review, competing approaches, and partitioning a large search.
