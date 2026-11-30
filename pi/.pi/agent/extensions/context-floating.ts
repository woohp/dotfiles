import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, type TUI } from "@earendil-works/pi-tui";

type Snapshot = {
  tokens: number;
  max: number;
  pct: number;
  cacheHitPct: number | null;
  cost: number;
  isCodex: boolean;
};
type CodexQuota = { fiveHour: number; weekly: number };

const SLIDING_WINDOW_MS = 1000;
const MIN_SPAN_MS = 250;
const TOKEN_REGEX = /\w+|[^\s\w]/g;
const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const QUOTA_TTL_MS = 2 * 60 * 1000;

let enabled = true;
let tuiRef: TUI | undefined;
let snapshot: Snapshot = {
  tokens: 0,
  max: 0,
  pct: 0,
  cacheHitPct: null,
  cost: 0,
  isCodex: false,
};
let codexQuota: CodexQuota | null = null;
let quotaFetchedAt = 0;
let quotaInFlight = false;

let events: { time: number; tokens: number }[] = [];
let streaming = false;
let tokenCount = 0;
let startTime = 0;
let endTime = 0;
let ttftStart = 0;
let ttft: number | null = null;

export default function (pi: ExtensionAPI) {
  pi.on("session_start", (_event, ctx) => {
    if (enabled) snapshot = makeSnapshot(ctx);
    mountWidget(ctx);
    void refreshCodexQuota(ctx);
  });
  pi.on("message_end", (_event, ctx) => refresh(ctx));
  pi.on("model_select", (_event, ctx) => {
    refresh(ctx);
    void refreshCodexQuota(ctx);
  });

  pi.on("message_start", (event) => {
    if (event.message.role === "user") {
      ttftStart = Date.now();
      ttft = null;
    }
  });

  pi.on("message_update", (event) => {
    const ev = event.assistantMessageEvent;
    if (ev.type === "text_start" || ev.type === "thinking_start" || ev.type === "toolcall_start") {
      if (ttftStart && ttft == null) ttft = Date.now() - ttftStart;
      startStream();
      return;
    }
    if (ev.type === "text_delta" || ev.type === "thinking_delta" || ev.type === "toolcall_delta") {
      recordDelta(ev.delta, ev.partial?.usage?.output);
      tuiRef?.requestRender();
    }
  });

  pi.on("agent_end", (event, ctx) => {
    if (streaming) {
      streaming = false;
      endTime = Date.now();
    }
    const output = event.messages.reduce(
      (acc, msg) => acc + (msg.role === "assistant" ? (msg.usage?.output ?? 0) : 0),
      0,
    );
    if (output > tokenCount) tokenCount = output;
    refresh(ctx);
    void refreshCodexQuota(ctx);
  });

  pi.on("session_shutdown", (_event, ctx) => {
    tuiRef = undefined;
    if (ctx.hasUI) ctx.ui.setWidget("context-floating", undefined);
  });

  pi.registerCommand("context-float", {
    description: "Toggle the always-on compact context usage widget",
    handler: async (args, ctx) => {
      const arg = args.trim().toLowerCase();
      enabled = arg === "on" ? true : arg === "off" ? false : !enabled;
      if (enabled) {
        snapshot = makeSnapshot(ctx);
        void refreshCodexQuota(ctx);
      }
      mountWidget(ctx);
      ctx.ui.notify(enabled ? "Context usage widget shown" : "Context usage widget hidden", "info");
    },
  });
}

function refresh(ctx: ExtensionContext) {
  if (!ctx.hasUI || !enabled) return;
  snapshot = makeSnapshot(ctx);
  tuiRef?.requestRender();
}

function mountWidget(ctx: ExtensionContext) {
  if (!ctx.hasUI) return;
  if (!enabled) {
    tuiRef = undefined;
    ctx.ui.setWidget("context-floating", undefined);
    return;
  }

  ctx.ui.setWidget(
    "context-floating",
    (tui, theme) => {
      tuiRef = tui;
      return {
        render: (width) => renderWidget(theme, width),
        invalidate() {},
        dispose() {
          if (tuiRef === tui) tuiRef = undefined;
        },
      };
    },
    { placement: "aboveEditor" },
  );
}

function renderWidget(theme: Theme, width: number): string[] {
  const barWidth = Math.max(10, Math.min(24, Math.floor(width * 0.18)));
  const filled = Math.max(0, Math.min(barWidth, Math.round((snapshot.pct / 100) * barWidth)));
  const barColor = snapshot.pct >= 90 ? "error" : snapshot.pct >= 70 ? "warning" : "accent";
  const bar = theme.fg(barColor, "▰".repeat(filled)) + theme.fg("dim", "▱".repeat(barWidth - filled));

  const sep = theme.fg("dim", " · ");
  const parts = [
    theme.fg("muted", `${compact(snapshot.tokens)}/${compact(snapshot.max)} (${snapshot.pct}%)`),
    theme.fg("muted", `cache ${snapshot.cacheHitPct == null ? "--" : `${snapshot.cacheHitPct}%`}`),
    theme.fg("muted", formatCost(snapshot.cost)),
  ];
  if (snapshot.isCodex && codexQuota) {
    parts.push(theme.fg(pctColor(codexQuota.fiveHour), `5h ${codexQuota.fiveHour}%`));
    parts.push(theme.fg(pctColor(codexQuota.weekly), `wk ${codexQuota.weekly}%`));
  }
  const left = truncateToWidth(`${theme.fg("dim", "ctx")} ${bar}  ${parts.join(sep)}`, width, "…");

  const leftW = visibleWidth(left);
  for (const right of [tpsSegment(theme, true), tpsSegment(theme, false)]) {
    const gap = width - leftW - visibleWidth(right);
    if (gap >= 2) return [`${left}${" ".repeat(gap)}${right}`];
  }
  return [left];
}

function makeSnapshot(ctx: ExtensionContext): Snapshot {
  const usage = ctx.getContextUsage();
  const max = usage?.contextWindow ?? ctx.model?.contextWindow ?? 0;
  const tokens = usage?.tokens ?? 0;

  let cacheRead = 0;
  let totalInput = 0;
  let cost = 0;

  for (const entry of ctx.sessionManager.getEntries()) {
    if (entry.type !== "message") continue;
    const msg = entry.message;
    if (msg.role === "assistant" && msg.usage) {
      const r = msg.usage.cacheRead ?? 0;
      cacheRead += r;
      totalInput += (msg.usage.input ?? 0) + r + (msg.usage.cacheWrite ?? 0);
      cost += msg.usage.cost?.total ?? 0;
    }
  }

  return {
    tokens,
    max,
    pct: max > 0 ? Math.round((tokens / max) * 100) : 0,
    cacheHitPct: totalInput > 0 ? Math.round((cacheRead / totalInput) * 100) : null,
    cost,
    isCodex: ctx.model?.provider === "openai-codex",
  };
}

async function refreshCodexQuota(ctx: ExtensionContext) {
  if (!ctx.hasUI || !enabled || ctx.model?.provider !== "openai-codex") return;
  if (quotaInFlight || Date.now() - quotaFetchedAt < QUOTA_TTL_MS) return;
  quotaInFlight = true;
  quotaFetchedAt = Date.now();
  try {
    const token = await ctx.modelRegistry.getApiKeyForProvider("openai-codex");
    if (!token) return;
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    const accountId = jwtAccountId(token);
    if (accountId) headers["ChatGPT-Account-Id"] = accountId;

    const res = await fetch(CODEX_USAGE_URL, { headers, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    const data = (await res.json()) as {
      rate_limit?: {
        primary_window?: { used_percent?: number };
        secondary_window?: { used_percent?: number };
      };
    };
    const fiveHour = data.rate_limit?.primary_window?.used_percent;
    const weekly = data.rate_limit?.secondary_window?.used_percent;
    if (typeof fiveHour === "number" && typeof weekly === "number") {
      codexQuota = { fiveHour: Math.round(fiveHour), weekly: Math.round(weekly) };
      tuiRef?.requestRender();
    }
  } catch {
    // ignore transient network/auth errors
  } finally {
    quotaInFlight = false;
  }
}

function jwtAccountId(token: string): string | undefined {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    return payload?.["https://api.openai.com/auth"]?.chatgpt_account_id;
  } catch {
    return undefined;
  }
}

function startStream() {
  if (streaming) return;
  streaming = true;
  events = [];
  tokenCount = 0;
  startTime = Date.now();
  endTime = 0;
}

function recordDelta(delta: string, providerOutput?: number) {
  if (!streaming) return;
  const now = Date.now();
  // Always feed the sliding window with estimated tokens; providers like
  // Anthropic report usage sporadically and would otherwise leave it empty.
  const estimated = (delta.match(TOKEN_REGEX) ?? []).length || 1;
  tokenCount += estimated;
  events.push({ time: now, tokens: estimated });
  pruneEvents(now);
  // Provider-reported cumulative counts are authoritative: snap the total up to them.
  if (typeof providerOutput === "number" && providerOutput > tokenCount) tokenCount = providerOutput;
}

function pruneEvents(now: number) {
  const cutoff = now - SLIDING_WINDOW_MS;
  let drop = 0;
  while (drop < events.length && events[drop].time < cutoff) drop++;
  if (drop > 0) events.splice(0, drop);
}

function tpsSegment(theme: Theme, detailed: boolean): string {
  const tps = currentTps();
  const value = tps == null ? theme.fg("dim", "--") : `${tpsAnsi(tps)}${tps.toFixed(1)} tok/s\x1b[0m`;
  const base = `${theme.fg("dim", "⚡")} ${value}`;
  if (!detailed || (tokenCount === 0 && ttft == null)) return base;
  const secs = elapsedSeconds();
  const parts = [secs >= 1 ? `${compact(tokenCount)} tok · ${secs.toFixed(0)}s` : `${compact(tokenCount)} tok`];
  if (ttft != null) parts.push(`TTFT ${(ttft / 1000).toFixed(1)}s`);
  return `${base}${theme.fg("dim", ` (${parts.join(" · ")})`)}`;
}

function currentTps(): number | null {
  if (!startTime) return null;
  if (!streaming) {
    const secs = elapsedSeconds();
    return secs > 0 ? tokenCount / secs : null;
  }
  const now = Date.now();
  pruneEvents(now);
  if (events.length === 0) return null;
  const tokens = events.reduce((sum, e) => sum + e.tokens, 0);
  const span = Math.max(now - events[0].time, MIN_SPAN_MS);
  return (1000 * tokens) / span;
}

function elapsedSeconds(): number {
  if (!startTime) return 0;
  return Math.max(0, ((endTime || Date.now()) - startTime) / 1000);
}

function tpsAnsi(tps: number): string {
  if (tps >= 45) return "\x1b[38;2;68;221;255m"; // #44ddff
  if (tps >= 30) return "\x1b[38;2;0;255;136m";  // #00ff88
  if (tps >= 15) return "\x1b[38;2;255;170;0m";  // #ffaa00
  return "\x1b[38;2;255;68;68m";                 // #ff4444
}

function compact(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1))}M`;
  if (Math.abs(n) >= 1_000) return `${Number((n / 1_000).toFixed(1))}k`;
  return `${Math.round(n)}`;
}

function formatCost(cost: number): string {
  if (cost <= 0) return "$0.00";
  if (cost < 0.01) return `$${cost.toFixed(3)}`;
  return `$${cost.toFixed(2)}`;
}

function pctColor(pct: number): "error" | "warning" | "muted" {
  if (pct >= 90) return "error";
  if (pct >= 70) return "warning";
  return "muted";
}
