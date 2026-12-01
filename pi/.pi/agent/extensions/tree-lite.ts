import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, truncateToWidth } from "@earendil-works/pi-tui";

type SessionEntry = ReturnType<ExtensionCommandContext["sessionManager"]["getEntries"]>[number];

type VisibleNode = {
  id: string;
  prefix: string;
  kind: string;
  text: string;
  suffix: string;
};

type VisibleEntry = {
  entry: SessionEntry;
  visible: { kind: string; text: string };
};

function summarizeText(text: string, max = 72): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  if (!oneLine) return "(empty)";
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

function getVisibleText(entry: SessionEntry): { kind: string; text: string } | undefined {
  if (entry.type === "message") {
    if (entry.message.role === "user") return { kind: "user", text: textOf(entry.message.content) };
    if (entry.message.role === "assistant") {
      const text = textOf(entry.message.content).trim();
      return text ? { kind: "assistant", text } : undefined;
    }
    return undefined;
  }

  if (entry.type === "branch_summary") return { kind: "summary", text: entry.summary };

  if (entry.type === "custom_message" && entry.display) {
    const text = textOf(entry.content);
    return text ? { kind: "custom", text } : undefined;
  }

  return undefined;
}

function textOf(content: string | readonly { type: string; text?: string }[]): string {
  if (typeof content === "string") return content;
  return content
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join(" ");
}

function getInitialSelectedId(ctx: ExtensionCommandContext, nodes: VisibleNode[]): string | undefined {
  const visibleIds = new Set(nodes.map((node) => node.id));
  let currentId = ctx.sessionManager.getLeafId();

  while (currentId) {
    if (visibleIds.has(currentId)) return currentId;
    const entry = ctx.sessionManager.getEntry(currentId);
    currentId = entry?.parentId ?? null;
  }

  return nodes[0]?.id;
}

function buildVisibleNodes(ctx: ExtensionCommandContext): VisibleNode[] {
  // Entries are append-only, so a parent is always seen before its children.
  const nearestVisible = new Map<string, string | null>(); // entry id -> itself if visible, else nearest visible ancestor
  const childrenByParent = new Map<string | null, VisibleEntry[]>();

  for (const entry of ctx.sessionManager.getEntries()) {
    const parentId = entry.parentId ? (nearestVisible.get(entry.parentId) ?? null) : null;
    const visible = getVisibleText(entry);
    nearestVisible.set(entry.id, visible ? entry.id : parentId);
    if (!visible) continue;

    const siblings = childrenByParent.get(parentId) ?? [];
    siblings.push({ entry, visible });
    childrenByParent.set(parentId, siblings);
  }

  const nodes: VisibleNode[] = [];
  const ancestorHasNext: boolean[] = [];
  type FlattenFrame = {
    items: VisibleEntry[];
    index: number;
    ancestorsDepth: number;
  };
  const stack: FlattenFrame[] = [{
    items: childrenByParent.get(null) ?? [],
    index: 0,
    ancestorsDepth: 0,
  }];

  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.index >= frame.items.length) {
      stack.pop();
      continue;
    }

    const item = frame.items[frame.index++];
    const branching = frame.items.length > 1;
    const isLast = frame.index === frame.items.length;
    const branchPrefix = ancestorHasNext
      .slice(0, frame.ancestorsDepth)
      .map((hasNext) => (hasNext ? "│  " : "   "))
      .join("");
    const connector = branching ? (isLast ? "└─ " : "├─ ") : "";
    const label = ctx.sessionManager.getLabel(item.entry.id);
    const suffix = label ? `  [${label}]` : "";

    nodes.push({
      id: item.entry.id,
      prefix: `${branchPrefix}${connector}`,
      kind: item.visible.kind,
      text: summarizeText(item.visible.text),
      suffix: `${suffix} · ${item.entry.id.slice(0, 8)}`,
    });

    ancestorHasNext[frame.ancestorsDepth] = branching && !isLast;
    stack.push({
      items: childrenByParent.get(item.entry.id) ?? [],
      index: 0,
      ancestorsDepth: branching ? frame.ancestorsDepth + 1 : frame.ancestorsDepth,
    });
  }

  return nodes;
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("t", {
    description: "Navigate the session tree without tool-call noise",
    handler: async (_args, ctx) => {
      const nodes = buildVisibleNodes(ctx);

      if (nodes.length === 0) {
        ctx.ui.notify("No visible tree entries", "info");
        return;
      }

      const initialSelectedId = getInitialSelectedId(ctx, nodes);

      const selectedId = await ctx.ui.custom<string | null>((tui, theme, _kb, done) => {
        let index = Math.max(0, nodes.findIndex((node) => node.id === initialSelectedId));
        let query = "";
        let filtered = nodes;
        let cachedWidth = 0;
        let cachedLines: string[] | undefined;

        const kindColor = (kind: string, text: string) => {
          if (kind === "user") return theme.fg("accent", text);
          if (kind === "assistant") return theme.fg("success", text);
          if (kind === "summary") return theme.fg("warning", text);
          return theme.fg("muted", text);
        };

        function setQuery(next: string) {
          query = next;
          const needle = query.trim().toLowerCase();
          filtered = needle
            ? nodes.filter((node) => `${node.kind} ${node.text} ${node.suffix}`.toLowerCase().includes(needle))
            : nodes;
          index = 0;
          refresh();
        }

        function refresh() {
          cachedLines = undefined;
          tui.requestRender();
        }

        function render(width: number): string[] {
          if (cachedLines && cachedWidth === width) return cachedLines;
          cachedWidth = width;

          const lines: string[] = [];
          const border = theme.fg("accent", "─".repeat(Math.max(0, width)));
          const bodyHeight = Math.max(5, Math.min(filtered.length || 1, 18));
          const start = Math.max(0, Math.min(index - Math.floor(bodyHeight / 2), Math.max(0, filtered.length - bodyHeight)));
          const end = Math.min(filtered.length, start + bodyHeight);

          lines.push(border);
          lines.push(truncateToWidth(` ${theme.fg("accent", theme.bold("Session Tree Lite"))}`, width));
          lines.push(truncateToWidth(` ${theme.fg("dim", "↑/↓: move • Enter: select • Esc: cancel")}`, width));
          lines.push(truncateToWidth(` ${theme.fg("muted", "Type to search:")} ${theme.fg("text", query)}`, width));
          lines.push(border);
          lines.push("");

          if (filtered.length === 0) {
            lines.push(truncateToWidth(` ${theme.fg("warning", "No matches")}`, width));
          } else {
            for (let i = start; i < end; i++) {
              const node = filtered[i];
              const selected = i === index;
              const marker = selected ? theme.fg("accent", "→ ") : "  ";
              const prefix = theme.fg("dim", node.prefix);
              const kind = kindColor(node.kind, `${node.kind}:`);
              const text = selected ? theme.bold(node.text) : node.text;
              const suffix = theme.fg("muted", node.suffix);
              lines.push(truncateToWidth(`${marker}${prefix}${kind} ${text}${suffix}`, width));
            }
          }

          lines.push("");
          lines.push(border);

          cachedLines = lines;
          return lines;
        }

        function handleInput(data: string) {
          if (matchesKey(data, Key.up)) {
            index = Math.max(0, index - 1);
            refresh();
            return;
          }
          if (matchesKey(data, Key.down)) {
            index = Math.min(Math.max(0, filtered.length - 1), index + 1);
            refresh();
            return;
          }
          if (matchesKey(data, Key.enter)) {
            done(filtered[index]?.id ?? null);
            return;
          }
          if (matchesKey(data, Key.backspace)) {
            setQuery(query.slice(0, -1));
            return;
          }
          if (matchesKey(data, Key.escape)) {
            done(null);
            return;
          }
          if (data.length === 1 && data >= " ") {
            setQuery(query + data);
          }
        }

        return {
          render,
          invalidate() {
            cachedLines = undefined;
          },
          handleInput,
        };
      });

      if (!selectedId) return;

      await ctx.navigateTree(selectedId, { summarize: false });
    },
  });
}
