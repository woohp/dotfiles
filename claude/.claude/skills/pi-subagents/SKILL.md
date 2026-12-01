---
name: pi-subagents
description: Delegate to Pi CLI workers (`subagent`). Only when the user explicitly asks for Pi subagents; otherwise use the Agent tool.
---

Read and follow `~/.pi/agent/skills/subagents.md`.

In Claude Code, run `subagent wait-any`/`wait-all` with Bash `run_in_background` so you are notified on completion instead of blocking.

A background wait only notifies you while the Claude Code process is alive. SDK hosts (`CLAUDE_CODE_ENTRYPOINT=sdk-*`, e.g. ChatUI's ACP integration) end the process with your turn, which kills the wait, and nothing wakes you later. Never end a turn relying on a background wait there: before finishing, block in the foreground (`timeout 900 subagent wait-any ...`) until the workers you still need have reported.

A SessionStart hook (`~/.claude/pi-subagent-env.sh`) sets `PI_SESSION_ID` and puts `subagent` on `PATH`. If either is missing, the hook did not run; say so rather than inventing a session ID.

Because Claude Code is not a Pi session, `PI_SESSION_FILE` is unset; use `subagent fork WORKER --from SOURCE_WORKER` (forking a finished Pi worker) rather than bare `subagent fork`.

`subagent` runs the `pi` CLI, which an SDK host's minimal `PATH` can leave out. If it fails with `required command not found: pi`, add pi's directory to `PATH` for that command: `~/.local/bin` on Linux, `/opt/homebrew/bin` on macOS.
