import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { extname, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const KINDS = ["class", "function"] as const;
const LANGUAGES = ["ts", "tsx", "js", "jsx", "python", "elixir", "c", "cpp", "rust"] as const;
const EXTENSION_LANGUAGES: Record<string, Language> = {
  ".ts": "ts",
  ".tsx": "tsx",
  ".js": "js",
  ".jsx": "jsx",
  ".py": "python",
  ".ex": "elixir",
  ".exs": "elixir",
  ".c": "c",
  ".h": "c",
  ".cc": "cpp",
  ".cpp": "cpp",
  ".cxx": "cpp",
  ".hh": "cpp",
  ".hpp": "cpp",
  ".hxx": "cpp",
  ".rs": "rust",
};

type AstKind = (typeof KINDS)[number];
type Language = (typeof LANGUAGES)[number];
type Rule = Record<string, unknown>;
type SgMatch = {
  text: string;
  range?: {
    byteOffset?: { start: number; end: number };
  };
};

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "ast_replace",
    label: "AST Replace",
    description: "Replace one whole named class, function, method, module, or struct.",
    promptSnippet: "Replace a whole named class, function, method, module, or struct in a file using ast-grep AST matching",
    promptGuidelines: [
      "Named targets only. No anonymous nodes.",
      "Provide exactly one of replacement or replacement_path.",
      "If replacement fails, its content is saved to a temp file. Retry with replacement_path.",
      "kind=class includes Elixir defmodule and Rust struct. C has no class.",
      "Use allowMultiple only when all same-name matches should change.",
    ],
    parameters: Type.Object({
      path: Type.String({ description: "File path to edit, relative to cwd unless absolute. A leading @ is ignored." }),
      kind: StringEnum(KINDS),
      name: Type.String({ description: "Target name." }),
      replacement: Type.Optional(Type.String({ description: "Whole replacement node. Provide exactly one of replacement or replacement_path." })),
      replacement_path: Type.Optional(Type.String({ description: "Path to a file containing the whole replacement node. Relative paths resolve from cwd. Provide exactly one of replacement or replacement_path." })),
      language: Type.Optional(StringEnum(LANGUAGES)),
      allowMultiple: Type.Optional(Type.Boolean({ description: "Replace all matches instead of erroring on multiple matches." })),
    }),

    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const replacement = await resolveReplacement(params, ctx.cwd);

      try {
        const cleanPath = params.path.replace(/^@/, "");
        const absolutePath = resolve(ctx.cwd, cleanPath);
        const language = params.language ?? inferLanguage(cleanPath);
        validateInput(params.kind, params.name, replacement);
        const rule = buildRule(params.kind, params.name, language);

        return await withFileMutationQueue(absolutePath, async () => {
          const source = await readFile(absolutePath, "utf8");
          const matches = await findMatches(absolutePath, language, rule, signal);

          if (matches.length === 0) {
            throw new Error(`No ${params.kind} declaration named ${params.name} found in ${cleanPath}`);
          }
          if (matches.length > 1 && !params.allowMultiple) {
            throw new Error(`Found ${matches.length} ${params.kind} declarations named ${params.name} in ${cleanPath}; set allowMultiple=true to replace all of them`);
          }

          const ranges = matches.map(getByteRange).sort((a, b) => b.start - a.start);
          let next = source;
          for (const range of ranges) {
            const reindented = reindentReplacement(replacement, getLineIndent(source, range.start));
            next = `${next.slice(0, range.start)}${reindented}${next.slice(range.end)}`;
          }
          await writeFile(absolutePath, next, "utf8");

          const summary = `Replaced ${ranges.length} ${params.kind} declaration${ranges.length === 1 ? "" : "s"} named ${params.name} in ${cleanPath}`;
          return {
            content: [{ type: "text", text: summary }],
            details: { path: cleanPath, kind: params.kind, name: params.name, replacements: ranges.length },
          };
        });
      } catch (error) {
        if (params.replacement_path !== undefined) throw error;
        throw new Error(await makeRetryableError(error, replacement));
      }
    },

    renderCall(args, theme, context) {
      const kind = typeof args.kind === "string" ? args.kind : "node";
      const name = typeof args.name === "string" ? args.name : "?";
      const path = typeof args.path === "string" ? args.path : "?";
      let text = theme.fg("toolTitle", theme.bold("ast_replace ")) + theme.fg("muted", `${kind} ${name} in ${path}`);

      text += renderArgs(args, theme, !!context?.expanded);

      return new Text(text, 0, 0);
    },

    renderResult(result, _options, theme, context) {
      const text = result.content[0];
      const msg = text?.type === "text" ? text.text : "";
      const prefix = context?.isError ? theme.fg("error", "✗ ") : theme.fg("success", "✓ ");
      return new Text(prefix + theme.fg("muted", msg), 0, 0);
    },
  });
}

function renderArgs(args: Record<string, unknown>, theme: any, expanded: boolean) {
  const lines: string[] = [];
  if (typeof args.replacement === "string") {
    const replacement = expanded
      ? args.replacement || "(empty replacement)"
      : collapseText(args.replacement);
    lines.push("", replacement);
  } else if (typeof args.replacement_path === "string") {
    lines.push("", `replacement_path: ${args.replacement_path}`);
  }
  return lines.length > 0 ? "\n" + theme.fg("muted", lines.join("\n")) : "";
}

function collapseText(text: string) {
  if (!text) return "(empty replacement)";
  const maxLines = 10;
  const lines = text.split("\n");
  const preview = lines.slice(0, maxLines).join("\n");
  const remaining = lines.length - maxLines;
  return remaining > 0 ? `${preview}\n... (${remaining} more lines)` : preview;
}

async function resolveReplacement(params: { replacement?: string; replacement_path?: string }, cwd: string): Promise<string> {
  const hasReplacement = params.replacement !== undefined;
  const hasReplacementPath = params.replacement_path !== undefined;
  if (hasReplacement === hasReplacementPath) throw new Error("Provide exactly one of replacement or replacement_path");
  if (hasReplacement) return params.replacement!;

  const cleanPath = params.replacement_path!.replace(/^@/, "");
  return readFile(resolve(cwd, cleanPath), "utf8");
}

function inferLanguage(path: string): Language {
  const language = EXTENSION_LANGUAGES[extname(path)];
  if (!language) throw new Error(`Unsupported language; pass language as one of ${LANGUAGES.join(", ")}`);
  return language;
}

function validateInput(kind: AstKind, name: string, replacement: string) {
  if (!IDENTIFIER.test(name)) throw new Error(`Invalid ${kind} name: ${name}`);
  if (!replacement.trim()) throw new Error("replacement must not be empty");
}

// ast-grep rule matching the declaration whose name node is exactly `name`.
function buildRule(kind: AstKind, name: string, language: Language): Rule {
  const escaped = escapeRegExp(name);
  const exact = `^${escaped}$`;
  const named = (nodeKind: string) => ({ kind: nodeKind, has: { field: "name", regex: exact } });

  switch (language) {
    case "python":
      return named(kind === "class" ? "class_definition" : "function_definition");
    case "rust":
      return named(kind === "class" ? "struct_item" : "function_item");
    case "c":
    case "cpp": {
      if (kind === "class") {
        if (language === "c") throw new Error("C does not support class declarations");
        return { kind: "class_specifier", all: [{ has: { field: "name", regex: exact } }, { has: { field: "body", kind: "field_declaration_list" } }] };
      }
      // The function_declarator may sit under pointer/reference declarators; its name may be qualified (Foo::bar).
      const declarator = { kind: "function_declarator", has: { field: "declarator", regex: `(^|::)${escaped}$` } };
      return { kind: "function_definition", has: { field: "declarator", any: [declarator, { has: { ...declarator, stopBy: "end" } }] } };
    }
    case "elixir": {
      const callTo = (target: string) => ({ kind: "call", has: { field: "target", regex: target } });
      const macroCall = (macro: string, argument: Rule) => ({ all: [callTo(`^${macro}$`), { has: { kind: "arguments", has: argument } }] });
      if (kind === "class") return macroCall("defmodule", { kind: "alias", regex: exact });
      // def foo do / def foo(args) do / def foo(args) when guard do
      return macroCall("def", { any: [{ kind: "identifier", regex: exact }, callTo(exact), { kind: "binary_operator", has: { field: "left", ...callTo(exact) } }] });
    }
    default: {
      const boundTo = (valueKinds: string[]) => ({
        kind: "lexical_declaration",
        has: { kind: "variable_declarator", all: [{ has: { field: "name", regex: exact } }, { has: { field: "value", any: valueKinds.map((k) => ({ kind: k })) } }] },
      });
      const declaration = {
        any: kind === "class"
          ? [named("class_declaration"), named("abstract_class_declaration"), boundTo(["class"])]
          : [named("function_declaration"), named("generator_function_declaration"), named("method_definition"), boundTo(["arrow_function", "function_expression", "generator_function"])],
      };
      // Replace the whole export statement when the declaration is exported.
      return { any: [{ kind: "export_statement", has: declaration }, { ...declaration, not: { inside: { kind: "export_statement" } } }] };
    }
  }
}

async function findMatches(path: string, language: Language, rule: Rule, signal?: AbortSignal): Promise<SgMatch[]> {
  const inlineRule = JSON.stringify({ id: "ast-replace", language, rule });
  try {
    const { stdout } = await execFileAsync("ast-grep", ["scan", "--json=compact", "--inline-rules", inlineRule, path], {
      maxBuffer: 10 * 1024 * 1024,
      signal,
    });
    return JSON.parse(stdout) as SgMatch[];
  } catch (error: any) {
    if (error?.code === "ENOENT") throw new Error("ast-grep executable `ast-grep` was not found in PATH");
    throw error;
  }
}

async function makeRetryableError(error: unknown, replacement: string): Promise<string> {
  const replacementPath = resolve(tmpdir(), `ast-replace-${randomUUID().slice(0, 10)}.txt`);
  await writeFile(replacementPath, replacement, "utf8");
  const message = error instanceof Error ? error.message : String(error);
  return `${message}\n\nThe replacement was saved to:\n${replacementPath}\n\nRetry ast_replace with replacement_path set to that file.`;
}

function getByteRange(match: SgMatch): { start: number; end: number } {
  const range = match.range?.byteOffset;
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)) {
    throw new Error("ast-grep did not return byte offsets for a match");
  }
  return { start: range.start, end: range.end };
}

function getLineIndent(source: string, offset: number): string {
  const lineStart = source.lastIndexOf("\n", offset - 1) + 1;
  const prefix = source.slice(lineStart, offset);
  const match = prefix.match(/^[\t ]*$/);
  return match ? prefix : "";
}

function reindentReplacement(replacement: string, indent: string): string {
  const normalized = stripReplacementBaseIndent(replacement.trimEnd());
  const lines = normalized.split("\n");
  return lines.map((line, index) => (index === 0 || line.length === 0 ? line : `${indent}${line}`)).join("\n");
}

function stripReplacementBaseIndent(text: string): string {
  const lines = text.replace(/^\n+/, "").split("\n");
  const firstNonEmpty = lines.find((line) => line.trim().length > 0);
  const baseIndent = firstNonEmpty?.match(/^[\t ]*/)?.[0] ?? "";

  if (!baseIndent) return lines.join("\n");

  return lines.map((line) => (line.startsWith(baseIndent) ? line.slice(baseIndent.length) : line)).join("\n");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
