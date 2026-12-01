import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { type Static, Type } from "typebox";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

type RegexEditParams = Static<typeof parameters>;

type Match = { from: number; to: number };

export default function (pi: ExtensionAPI) {
    pi.registerTool({
        name: "regex_edit",
        label: "Regex Edit",
        description:
            "Replace text with a line-scoped JavaScript regex and $ templates. Matches are unique by default; select an occurrence or all explicitly. Empty replacements delete, and zero-width matches insert.",
        promptSnippet:
            "Replace, insert, delete, or transform text with a line-scoped JavaScript regex",
        promptGuidelines: [
            "Prefer regex_edit when a short unique pattern avoids restating a long target, and for repeated, flexible, multiline, or capture-based edits. Use exact anchors only when they are safer and shorter.",
            "regex_edit uses JavaScript regex encoded in JSON, so escape backslashes (\\s becomes \\\\s). Line bounds constrain where matches begin.",
            "regex_edit requires a unique match by default. Specify occurrence or all when needed, and use dry_run for broad all-match edits.",
            "regex_edit replacements use JavaScript $ templates ($1, $<name>, $&, $$). Empty content deletes, and zero-width matches insert.",
            "regex_edit examples: ^prefix.*$ with m replaces a line; \\bfoo\\b with all replaces words; START[\\s\\S]*?END replaces a block; (?=anchor) inserts; (\\w+)-(\\d+) with $2:$1 reorders.",
            "Use AST-aware tools instead of regex_edit for structural or arbitrarily nested code.",
        ],
        parameters,

        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
            validateParams(params);

            const cleanPath = params.path.replace(/^@/, "");
            const absolutePath = resolve(ctx.cwd, cleanPath);
            const content = await resolveContent(params, ctx.cwd);

            try {
                return await withFileMutationQueue(absolutePath, async () => {
                    const source = await readFile(absolutePath, "utf8");
                    const matches = selectMatches(source, params);
                    const { next, replacementChars } = applyMatches(
                        source,
                        matches,
                        params,
                        content,
                    );
                    const replacedChars = matches.reduce(
                        (total, match) => total + match.to - match.from,
                        0,
                    );

                    if (!params.dry_run) {
                        await writeFile(absolutePath, next, "utf8");
                    }

                    const action = params.dry_run ? "Would update" : "Updated";
                    const noun = matches.length === 1 ? "match" : "matches";
                    const summary =
                        `${action} ${cleanPath}: replaced ${matches.length} ${noun} (${replacedChars} chars) with ${replacementChars} chars`;
                    return {
                        content: [{ type: "text", text: summary }],
                        details: {
                            path: cleanPath,
                            pattern: params.pattern,
                            flags: params.flags ?? "",
                            dry_run: !!params.dry_run,
                            match_count: matches.length,
                            replaced_chars: replacedChars,
                            replacement_chars: replacementChars,
                        },
                    };
                });
            } catch (error) {
                throw new Error(await makeRetryableError(error, content));
            }
        },

        renderCall(args, theme, context) {
            const path = typeof args.path === "string" ? args.path : "?";
            const scope = renderScope(args);
            const selection = args.all === true
                ? "all"
                : typeof args.occurrence === "number"
                ? `occurrence ${args.occurrence}`
                : "unique";
            let text = theme.fg("toolTitle", theme.bold("regex_edit ")) +
                theme.fg("muted", `${path} ${scope} ${selection}`);

            text += renderArgs(args, theme, !!context?.expanded);

            return new Text(text, 0, 0);
        },

        renderResult(result, _options, theme, context) {
            const content = result.content[0];
            const message = content?.type === "text" ? content.text : "";
            const prefix = context?.isError
                ? theme.fg("error", "✗ ")
                : theme.fg("success", "✓ ");
            return new Text(prefix + theme.fg("muted", message), 0, 0);
        },
    });
}

const parameters = Type.Object({
    path: Type.String({
        description:
            "File path, relative to cwd unless absolute. A leading @ is ignored.",
    }),
    pattern: Type.String({
        description:
            "JavaScript regex source. JSON-escape backslashes (use \\\\s for regex \\s).",
    }),
    flags: Type.Optional(
        Type.String({
            description:
                "JavaScript flags: i, m, s, u, v. Use all instead of g; y and d are unsupported.",
        }),
    ),
    start_line: Type.Optional(
        Type.Number({
            description: "First 1-indexed line where a match may begin.",
        }),
    ),
    end_line: Type.Optional(
        Type.Number({
            description: "Last 1-indexed line where a match may begin.",
        }),
    ),
    occurrence: Type.Optional(
        Type.Number({
            description:
                "Replace this 1-indexed match. Cannot combine with all.",
        }),
    ),
    all: Type.Optional(
        Type.Boolean({
            description:
                "Replace all non-overlapping matches. Cannot combine with occurrence.",
        }),
    ),
    content: Type.Optional(
        Type.String({
            description:
                "JavaScript replacement template ($1, $<name>, $&, $`, $', $$). Empty content deletes. Provide exactly one of content or content_path.",
        }),
    ),
    content_path: Type.Optional(
        Type.String({
            description:
                "File containing the replacement template, relative to cwd. Provide exactly one of content or content_path.",
        }),
    ),
    dry_run: Type.Optional(
        Type.Boolean({
            description: "Report changes without writing the file.",
        }),
    ),
});

function renderScope(args: Record<string, unknown>) {
    const start = typeof args.start_line === "number" ? args.start_line : 1;
    const end = typeof args.end_line === "number" ? args.end_line : "EOF";
    return start === end ? `line ${start}` : `lines ${start}-${end}`;
}

function renderArgs(
    args: Record<string, unknown>,
    theme: any,
    expanded: boolean,
) {
    const lines = ["", `pattern: ${formatInline(args.pattern, 120)}`];
    if (typeof args.flags === "string" && args.flags) {
        lines.push(`flags: ${args.flags}`);
    }
    if (typeof args.content === "string") {
        const content = expanded
            ? args.content || "(empty replacement)"
            : collapseText(args.content);
        lines.push("", content);
    } else if (typeof args.content_path === "string") {
        lines.push("", `content_path: ${args.content_path}`);
    }
    return "\n" + theme.fg("muted", lines.join("\n"));
}

function formatInline(value: unknown, maxChars: number) {
    const text = typeof value === "string" ? JSON.stringify(value) : "?";
    return text.length > maxChars ? text.slice(0, maxChars - 1) + "…" : text;
}

function collapseText(text: string) {
    if (!text) return "(empty replacement)";
    const maxLines = 10;
    const lines = text.split("\n");
    const preview = lines.slice(0, maxLines).join("\n");
    const remaining = lines.length - maxLines;
    return remaining > 0
        ? `${preview}\n... (${remaining} more lines)`
        : preview;
}

function resolveContent(params: RegexEditParams, cwd: string) {
    const hasContent = params.content !== undefined;
    const hasContentPath = params.content_path !== undefined;
    if (hasContent === hasContentPath) {
        throw new Error("Provide exactly one of content or content_path");
    }
    if (hasContent) return params.content!;

    const cleanPath = params.content_path!.replace(/^@/, "");
    return readFile(resolve(cwd, cleanPath), "utf8");
}

async function makeRetryableError(error: unknown, content: string) {
    const tempRoot = existsSync("/tmp") ? "/tmp" : tmpdir();
    const contentPath = resolve(
        tempRoot,
        `re-${randomUUID().slice(0, 10)}.txt`,
    );
    await writeFile(contentPath, content, "utf8");
    const message = error instanceof Error ? error.message : String(error);
    return `${message}\n\nThe requested content was saved to:\n${contentPath}\n\nRetry regex_edit with content_path set to that file, and adjust the pattern, flags, line scope, or match selection.`;
}

function validateParams(params: RegexEditParams) {
    if (!params.pattern) throw new Error("pattern must be non-empty");
    validatePositiveInteger("start_line", params.start_line);
    validatePositiveInteger("end_line", params.end_line);
    validatePositiveInteger("occurrence", params.occurrence);
    if (
        params.start_line !== undefined &&
        params.end_line !== undefined &&
        params.start_line > params.end_line
    ) {
        throw new Error("start_line must be less than or equal to end_line");
    }
    if (params.occurrence !== undefined && params.all === true) {
        throw new Error("occurrence and all are mutually exclusive");
    }
    validateFlags(params.flags ?? "");
}

function validatePositiveInteger(name: string, value: number | undefined) {
    if (value !== undefined && (!Number.isInteger(value) || value < 1)) {
        throw new Error(`${name} must be a positive integer`);
    }
}

function validateFlags(flags: string) {
    for (const flag of flags) {
        if (!"imsuv".includes(flag)) {
            const hint = flag === "g" ? "; use all: true instead of g" : "";
            throw new Error(`Unsupported regex flag: ${flag}${hint}`);
        }
    }
}

function selectMatches(source: string, params: RegexEditParams) {
    const lineStarts = getLineStarts(source);
    const startLine = params.start_line ?? 1;
    const endLine = params.end_line ?? lineStarts.length;
    validateLineScope(startLine, endLine, lineStarts.length);

    const matches = findMatches(
        source,
        params,
        lineStarts[startLine - 1],
        endLine < lineStarts.length ? lineStarts[endLine] : source.length + 1,
    );
    if (matches.length === 0) {
        throw new Error(
            `No regex match found beginning on lines ${startLine}-${endLine}`,
        );
    }

    if (params.all === true) return matches;
    if (params.occurrence !== undefined) {
        if (params.occurrence > matches.length) {
            throw new Error(
                `Occurrence ${params.occurrence} does not exist; found ${matches.length} matches in scope`,
            );
        }
        return [matches[params.occurrence - 1]];
    }
    if (matches.length > 1) {
        throw new Error(
            `Ambiguous regex: found ${matches.length} matches in scope; provide occurrence or all: true`,
        );
    }
    return matches;
}

function validateLineScope(
    startLine: number,
    endLine: number,
    lineCount: number,
) {
    if (startLine > lineCount) {
        throw new Error(
            `start_line ${startLine} is past end of file (${lineCount} lines)`,
        );
    }
    if (endLine > lineCount) {
        throw new Error(
            `end_line ${endLine} is past end of file (${lineCount} lines)`,
        );
    }
}

function findMatches(
    source: string,
    params: RegexEditParams,
    from: number,
    to: number,
) {
    let regex: RegExp;
    try {
        regex = new RegExp(params.pattern, (params.flags ?? "") + "g");
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Invalid regular expression: ${message}`);
    }

    // matchAll starts at lastIndex and steps past zero-width matches by code point.
    regex.lastIndex = from;
    const matches: Match[] = [];
    for (const match of source.matchAll(regex)) {
        if (match.index >= to) break;
        matches.push({ from: match.index, to: match.index + match[0].length });
    }
    return matches;
}

function applyMatches(
    source: string,
    matches: Match[],
    params: RegexEditParams,
    template: string,
) {
    // A sticky regex replaces only the match at lastIndex, expanding $ templates
    // natively against the whole source; slice that replacement back out.
    const sticky = new RegExp(params.pattern, (params.flags ?? "") + "y");
    const chunks: string[] = [];
    let offset = 0;
    let replacementChars = 0;
    for (const match of matches) {
        sticky.lastIndex = match.from;
        const replaced = sticky[Symbol.replace](source, template);
        const replacement = replaced.slice(
            match.from,
            replaced.length - (source.length - match.to),
        );
        chunks.push(source.slice(offset, match.from), replacement);
        replacementChars += replacement.length;
        offset = match.to;
    }
    chunks.push(source.slice(offset));
    return { next: chunks.join(""), replacementChars };
}

function getLineStarts(source: string) {
    const starts = [0];
    for (let index = 0; index < source.length; index++) {
        if (source[index] === "\n") starts.push(index + 1);
    }
    return starts;
}
