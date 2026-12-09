import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isBashToolResult } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

const DEFAULT_HISTORY_LIMIT = 10;
const MAX_HISTORY = 100;

type BashRecord = {
  id: string;
  command: string;
  cwd: string;
  source: "bash" | "user_bash" | "bash_again";
  timestamp: number;
};

type BashAgainDetails = { ref: string; reran: string; command: string; cwd: string };

export default function (pi: ExtensionAPI) {
  let records: BashRecord[] = [];
  let nextId = 1;

  function save(command: string, cwd: string, source: BashRecord["source"]): BashRecord {
    const record = { id: `b${nextId++}`, command, cwd, source, timestamp: Date.now() };
    records.push(record);
    if (records.length > MAX_HISTORY) records = records.slice(-MAX_HISTORY);
    return record;
  }

  function reconstructState(ctx: ExtensionContext) {
    records = restoreFromTranscript(ctx);
    nextId = maxRecordId(records) + 1;
  }

  pi.on("session_start", async (_event, ctx) => reconstructState(ctx));
  pi.on("session_tree", async (_event, ctx) => reconstructState(ctx));

  pi.on("tool_result", async (event, ctx) => {
    // bash_again's own nested bash call is recorded by bash_again.
    if (!isBashToolResult(event) || event.parentToolCallId || typeof event.input.command !== "string") return;

    const record = save(event.input.command, ctx.cwd, "bash");
    return { content: [...event.content, { type: "text", text: `[bash ref: ${record.id}]` }] };
  });

  pi.on("user_bash", (event) => {
    save(event.command, event.cwd, "user_bash");
  });

  pi.registerTool({
    name: "bash_again",
    label: "Bash Again",
    description: "Re-run a previous bash command by ref, or by negative index where -1 is the previous command, -2 is the command before that, etc.",
    promptSnippet: "Re-run a previous bash command by ref or negative index",
    promptGuidelines: [
      "Use bash_again to re-run an earlier bash command by ref like b3, or by negative index like -1 for the previous bash command.",
      "bash_again always returns the saved ref for the command it re-ran.",
      "Each bash_again execution is saved as a new history entry, so after bash_again -1, -1 refers to that rerun, -2 to the command it reran, and earlier commands shift back.",
    ],
    parameters: Type.Object({
      ref: Type.Union([Type.String(), Type.Number()], {
        description: "Command ref such as b3, or a negative integer: -1 is previous command, -2 is the command before that.",
      }),
      timeout: Type.Optional(Type.Number({ description: "Timeout in seconds (optional, no default timeout)." })),
      background: Type.Optional(Type.Boolean({ description: "Run detached, like bash's background flag." })),
    }),
    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      const record = resolveRef(params.ref, records);
      const rerun = save(record.command, record.cwd, "bash_again");
      const header = `[bash_again ref: ${rerun.id}; reran: ${record.id}]\n$ ${record.command}`;
      // Going through the registered bash tool picks up its wrappers (background jobs, shell
      // settings). A nested call runs in ctx.cwd, so cd first when the record ran elsewhere.
      const command = record.cwd === ctx.cwd ? record.command : `cd ${shellQuote(record.cwd)} || exit 1\n${record.command}`;
      const args = { command, timeout: params.timeout, ...(params.background && { background: true }) };
      const { result, isError } = await ctx.executeTool("bash", args, { signal, onUpdate });
      const details: BashAgainDetails = { ref: rerun.id, reran: record.id, command: record.command, cwd: record.cwd };
      return { content: [{ type: "text", text: header }, ...result.content], details, isError };
    },
    renderCall(args, theme) {
      const ref = typeof args.ref === "string" || typeof args.ref === "number" ? String(args.ref) : "?";
      return new Text(theme.fg("toolTitle", theme.bold("bash_again ")) + theme.fg("muted", ref), 0, 0);
    },
  });

  pi.registerTool({
    name: "bash_history",
    label: "Bash History",
    description: "List recent bash command refs available for bash_again.",
    promptSnippet: "List recent bash command refs available for bash_again",
    promptGuidelines: ["Use bash_history when you need to discover refs for previous bash commands before calling bash_again."],
    parameters: Type.Object({
      limit: Type.Optional(Type.Number({ description: `Number of recent commands to show. Default: ${DEFAULT_HISTORY_LIMIT}.` })),
    }),
    async execute(_toolCallId, params) {
      const limit = params.limit === undefined ? DEFAULT_HISTORY_LIMIT : Math.max(1, Math.min(MAX_HISTORY, Math.floor(params.limit)));
      const recent = records.slice(-limit).reverse();
      const text = recent.length === 0 ? "No bash command history." : recent.map(formatHistoryRecord).join("\n");
      return { content: [{ type: "text", text }], details: { records: recent } };
    },
  });
}

function resolveRef(ref: string | number, records: BashRecord[]): BashRecord {
  if (typeof ref === "number") return resolveNegativeIndex(ref, records);

  const trimmed = ref.trim();
  if (/^-\d+$/.test(trimmed)) return resolveNegativeIndex(Number(trimmed), records);

  const record = records.find((item) => item.id === trimmed);
  if (!record) throw new Error(`No bash command found for ref ${trimmed}`);
  return record;
}

function resolveNegativeIndex(index: number, records: BashRecord[]): BashRecord {
  if (!Number.isInteger(index) || index >= 0) throw new Error("Negative refs must be integers like -1, -2, etc.");
  const record = records[records.length + index];
  if (!record) throw new Error(`No bash command found for ref ${index}`);
  return record;
}

function formatHistoryRecord(record: BashRecord): string {
  const age = new Date(record.timestamp).toLocaleTimeString();
  return `${record.id} ${record.source} cwd=${record.cwd} at ${age}: ${truncateLine(record.command, 160)}`;
}

function restoreFromTranscript(ctx: ExtensionContext): BashRecord[] {
  const records: BashRecord[] = [];
  const bashCommands = new Map<string, string>();

  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type !== "message") continue;
    const { message } = entry;
    const timestamp = Date.parse(entry.timestamp);

    if (message.role === "assistant") {
      for (const part of message.content) {
        if (part.type === "toolCall" && part.name === "bash" && typeof part.arguments.command === "string") {
          bashCommands.set(part.id, part.arguments.command);
        }
      }
    } else if (message.role === "toolResult" && message.toolName === "bash") {
      const command = bashCommands.get(message.toolCallId);
      const text = message.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
      const id = text.match(/\[bash ref: (b\d+)\]/)?.[1];
      if (command && id) records.push({ id, command, cwd: ctx.cwd, source: "bash", timestamp });
    } else if (message.role === "toolResult" && message.toolName === "bash_again") {
      // Older thrown reruns (abort, timeout) were stored without details.
      const details = message.details as Partial<BashAgainDetails> | undefined;
      if (details?.ref && details.command && details.cwd) {
        records.push({ id: details.ref, command: details.command, cwd: details.cwd, source: "bash_again", timestamp });
      }
    }
  }

  return records.slice(-MAX_HISTORY);
}

function maxRecordId(records: BashRecord[]): number {
  return records.reduce((max, record) => Math.max(max, Number(record.id.slice(1)) || 0), 0);
}

function shellQuote(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

function truncateLine(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}
