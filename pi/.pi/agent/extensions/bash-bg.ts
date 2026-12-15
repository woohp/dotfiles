import { randomBytes } from "node:crypto";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createBashToolDefinition } from "@earendil-works/pi-coding-agent";
import { Box, MouseRegion, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

// Adds `background: true` to the built-in bash tool. A background command runs through the
// built-in tool unchanged (same output limits, full output saved to a temp file, PI_*
// environment), and its result is steered into the conversation when it ends, which also
// wakes an idle agent. The footer shows how many jobs are running, and /bg lists them and
// cancels one. A delivered result is drawn like a finished bash call, collapsed to its tail
// until expanded with the usual shortcut or, in fullscreen mode, a click. Jobs live in memory only: quitting or reloading Pi cancels them without
// delivering anything.

type Job = {
	command: string;
	startedAt: number;
	controller: AbortController;
	cancelled: boolean;
	// Set when the result goes back some other way (bash_cancel) or nowhere (shutdown), so it
	// is not steered into the conversation.
	silent: boolean;
	done: Promise<string>;
};

type BashResult = Parameters<NonNullable<ReturnType<typeof createBashToolDefinition>["renderResult"]>>[0];

// Carried by a delivered result message so it can be drawn like a bash tool row.
type ResultDetails = {
	job: string;
	status: string;
	command: string;
	durationMs: number;
	result: BashResult;
};

export default function (pi: ExtensionAPI) {
	// Settings can't be read while loading, so this first definition only supplies the tool's
	// metadata; session_start rebuilds it with the shell settings the built-in bash uses.
	let bash = createBashToolDefinition(process.cwd());
	const jobs = new Map<string, Job>();

	pi.on("session_start", () => {
		const settings = pi.getSettings();
		bash = createBashToolDefinition(process.cwd(), {
			shellPath: settings.shellPath,
			commandPrefix: settings.shellCommandPrefix,
		});
	});

	pi.registerTool({
		...bash,
		description: `${bash.description} Set background to true to run it detached; its result arrives later as a message.`,
		promptGuidelines: [
			...(bash.promptGuidelines ?? []),
			'A bash call with background: true returns a job id at once. When the command ends, the same result a foreground call would return arrives as a message wrapped in <bash_result job="...">. Use it for commands expected to take more than a minute or two. Do not poll or sleep for the result; end your turn if nothing else is left to do. bash_cancel stops a job.',
		],
		// A background start resolves to its job id rather than the command's result.
		outputSchema: Type.Union([bash.outputSchema!, Type.Object({ job: Type.String() })]),
		parameters: Type.Object({
			...bash.parameters.properties,
			background: Type.Optional(
				Type.Boolean({
					description: "Run detached and return a job id at once; the result arrives later as a message",
				}),
			),
		}),
		async execute(toolCallId, { background, ...params }, signal, onUpdate, ctx) {
			// Without a UI (pi -p, JSON mode) Pi exits when the turn ends, so nothing could deliver the result.
			if (!background || !ctx.hasUI) return bash.execute(toolCallId, params, signal, onUpdate, ctx);

			const id = randomBytes(4).toString("hex");
			const controller = new AbortController();
			const job = { command: params.command, startedAt: Date.now(), controller, cancelled: false, silent: false } as Job;
			job.done = bash
				.execute(toolCallId, params, controller.signal, undefined, ctx)
				.then(
					(result) => ({ status: result.isError ? "failed" : "completed", result }),
					(error) => ({
						status: job.cancelled ? "cancelled" : "failed",
						result: {
							content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }],
							details: undefined,
						},
					}),
				)
				.then(({ status, result }) => {
					jobs.delete(id);
					const text = result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
					const content = `<bash_result job="${id}" status="${status}">\n${text || "(no output)"}\n</bash_result>`;
					// After shutdown ctx is stale and would throw, so a silent job leaves it alone.
					if (!job.silent) {
						updateStatus(ctx);
						const details: ResultDetails = {
							job: id,
							status,
							command: params.command,
							durationMs: Date.now() - job.startedAt,
							result: { content: result.content, details: result.details },
						};
						pi.sendMessage(
							{ customType: "bash-bg", content, display: true, details },
							{ deliverAs: "steer", triggerTurn: true },
						);
					}
					return content;
				});
			jobs.set(id, job);
			updateStatus(ctx);

			return {
				content: [{ type: "text", text: `Started background job ${id}.` }],
				structuredContent: { job: id },
				details: undefined,
			};
		},
	});

	pi.registerMessageRenderer<ResultDetails>("bash-bg", (message, options, theme) => {
		// Results delivered before details were attached fall back to the default rendering.
		if (!message.details) return undefined;
		const { job, status, command, durationMs, result } = message.details;
		const isError = status !== "completed";
		let expanded = options.expanded;
		const box = new Box(options.outputPad, 1, (text) => theme.bg(isError ? "toolErrorBg" : "toolSuccessBg", text));
		const draw = () => {
			box.clear();
			box.addChild(
				new Text(theme.fg("toolTitle", theme.bold(`$ ${command}`)) + theme.fg("muted", ` (background ${job}, ${status})`), 0, 0),
			);
			box.addChild(
				bash.renderResult!(result, { expanded, isPartial: false }, theme, {
					args: { command },
					toolCallId: job,
					invalidate: () => {},
					lastComponent: undefined,
					state: { startedAt: undefined, endedAt: undefined, interval: undefined },
					cwd: process.cwd(),
					executionStarted: true,
					argsComplete: true,
					isPartial: false,
					expanded,
					showImages: false,
					isError,
					durationMs,
					outputPad: options.outputPad,
					keyText: options.keyText,
					keyHint: options.keyHint,
				}),
			);
		};
		draw();
		return new MouseRegion(box, (event) => {
			if (event.type !== "click" || event.button !== "left") return undefined;
			expanded = !expanded;
			draw();
			return { handled: true };
		});
	});

	pi.registerTool({
		name: "bash_cancel",
		label: "bash cancel",
		description: "Stop a background bash job by its id and return its output so far.",
		parameters: Type.Object({ job: Type.String({ description: "Job id returned by a background bash call" }) }),
		async execute(_toolCallId, { job: id }, _signal, _onUpdate, ctx) {
			const job = jobs.get(id);
			if (!job) throw new Error(`No running background job: ${id}`);
			job.silent = true;
			const text = await cancel(job);
			updateStatus(ctx);
			return { content: [{ type: "text", text }], details: undefined };
		},
	});

	// Cancelling here still delivers the result, so an agent waiting on the job hears about it.
	pi.registerCommand("bg", {
		description: "List running background bash jobs and cancel one",
		handler: async (_args, ctx) => {
			if (jobs.size === 0) return ctx.ui.notify("No background jobs running.", "info");
			const entries = [...jobs].map(([id, job]) => ({ id, job, label: describe(id, job) }));
			const choice = await ctx.ui.select("Background jobs (pick one to cancel)", entries.map((e) => e.label));
			const entry = entries.find((e) => e.label === choice);
			if (!entry || !jobs.has(entry.id)) return;
			if (await ctx.ui.confirm("Cancel background job?", entry.label)) await cancel(entry.job);
		},
	});

	pi.on("session_shutdown", () => {
		for (const job of jobs.values()) {
			job.silent = true;
			cancel(job);
		}
	});

	function cancel(job: Job) {
		job.cancelled = true;
		job.controller.abort();
		return job.done;
	}

	function updateStatus(ctx: ExtensionContext) {
		const { theme } = ctx.ui;
		const label = `${jobs.size} background shell${jobs.size === 1 ? "" : "s"} · /bg`;
		ctx.ui.setStatus("bash-bg", jobs.size ? theme.fg("accent", "●") + theme.fg("dim", ` ${label}`) : undefined);
	}

	function describe(id: string, job: Job) {
		const seconds = Math.floor((Date.now() - job.startedAt) / 1000);
		const elapsed = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m${seconds % 60}s`;
		const command = job.command.split("\n")[0];
		return `${id} · ${elapsed} · ${command.length > 60 ? `${command.slice(0, 60)}…` : command}`;
	}
}
