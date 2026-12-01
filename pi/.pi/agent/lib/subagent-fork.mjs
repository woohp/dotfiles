import * as fs from "node:fs";
import * as path from "node:path";

main();

function main() {
  const args = process.argv.slice(2);
  if (args.length !== 4) {
    fail("usage: subagent-fork.mjs <source-file> <session-dir> <new-session-id> <target-cwd>");
  }

  const [sourcePath, sessionDir, newSessionId, targetCwd] = args;
  const resolvedSource = path.resolve(sourcePath);
  const resolvedCwd = path.resolve(targetCwd);
  const entries = readEntries(resolvedSource);
  const sourceHeader = entries[0];
  const branch = trimIncompleteToolTurn(extractActiveBranch(entries));

  const timestamp = new Date().toISOString();
  const fileTimestamp = timestamp.replace(/[:.]/g, "-");
  const newHeader = {
    type: "session",
    version: sourceHeader.version ?? 3,
    id: newSessionId,
    timestamp,
    cwd: resolvedCwd,
    parentSession: resolvedSource,
  };

  fs.mkdirSync(sessionDir, { recursive: true });
  const destPath = path.join(sessionDir, `${fileTimestamp}_${newSessionId}.jsonl`);
  const tmpPath = `${destPath}.tmp`;

  const lines = [JSON.stringify(newHeader), ...branch.map((e) => JSON.stringify(e))];
  const payload = `${lines.join("\n")}\n`;

  try {
    fs.writeFileSync(tmpPath, payload, { mode: 0o600 });
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup errors.
    }
    fail(`cannot write forked session ${destPath}: ${err.message}`);
  }

  process.stdout.write(`${destPath}\n`);
}

function readEntries(sourcePath) {
  let raw;
  try {
    raw = fs.readFileSync(sourcePath, "utf8");
  } catch (err) {
    fail(`cannot read source session ${sourcePath}: ${err.message}`);
  }

  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    fail(`source session is empty: ${sourcePath}`);
  }

  const entries = [];
  for (const line of lines) {
    try {
      entries.push(JSON.parse(line));
    } catch {
      // Match Pi's loadEntriesFromFile: skip malformed or truncated lines anywhere in the file.
    }
  }

  if (entries.length === 0 || entries[0]?.type !== "session") {
    fail(`source session has no valid header: ${sourcePath}`);
  }

  return entries;
}

function extractActiveBranch(entries) {
  const byId = new Map();
  let leafId = null;

  for (let i = 1; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry || entry.type === "session") continue;
    if (typeof entry.id === "string") {
      byId.set(entry.id, entry);
      leafId = entry.id;
    }
  }

  const branch = [];
  const visited = new Set();
  let cur = leafId;
  while (cur !== null && cur !== undefined) {
    if (visited.has(cur)) break;
    visited.add(cur);
    const entry = byId.get(cur);
    if (!entry) break;
    branch.push(entry);
    cur = entry.parentId ?? null;
  }
  branch.reverse();
  return branch;
}

function trimIncompleteToolTurn(branch) {
  const answeredToolCallIds = new Set();

  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type === "compaction" || entry.type === "branch_summary") {
      break;
    }
    if (entry.type !== "message" || !entry.message) {
      continue;
    }

    const msg = entry.message;
    if (msg.role === "toolResult") {
      if (typeof msg.toolCallId === "string") {
        answeredToolCallIds.add(msg.toolCallId);
      }
      continue;
    }

    if (msg.role === "assistant") {
      const content = Array.isArray(msg.content) ? msg.content : [];
      const toolCallIds = content
        .filter((block) => block?.type === "toolCall" && typeof block.id === "string")
        .map((block) => block.id);

      if (toolCallIds.length > 0 && toolCallIds.some((id) => !answeredToolCallIds.has(id))) {
        return branch.slice(0, i);
      }
      break;
    }

    break;
  }

  return branch;
}

function fail(message) {
  process.stderr.write(`subagent-fork: ${message}\n`);
  process.exit(1);
}
