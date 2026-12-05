import { randomBytes } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createBashToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

// Adds `background: true` to the built-in bash tool. A background command runs through the
// built-in tool unchanged (same output limits, full output saved to a temp file, PI_*
// environment), and its result is steered into the conversation when it ends, which also
// wakes an idle agent. Jobs live in memory only: quitting or reloading Pi cancels them
// without delivering anything.

type Job = { controller: AbortController; cancelled: boolean; done: Promise<string> };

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
			const job = { controller, cancelled: false } as Job;
			job.done = bash
				.execute(toolCallId, params, controller.signal, undefined, ctx)
				.then(
					(result) => ({
						status: result.isError ? "failed" : "completed",
						text: result.content.map((part) => (part.type === "text" ? part.text : "")).join(""),
					}),
					(error) => ({
						status: job.cancelled ? "cancelled" : "failed",
						text: error instanceof Error ? error.message : String(error),
					}),
				)
				.then(({ status, text }) => {
					jobs.delete(id);
					const content = `<bash_result job="${id}" status="${status}">\n${text || "(no output)"}\n</bash_result>`;
					if (!job.cancelled) {
						pi.sendMessage({ customType: "bash-bg", content, display: true }, { deliverAs: "steer", triggerTurn: true });
					}
					return content;
				});
			jobs.set(id, job);

			return {
				content: [{ type: "text", text: `Started background job ${id}.` }],
				structuredContent: { job: id },
				details: undefined,
			};
		},
	});

	pi.registerTool({
		name: "bash_cancel",
		label: "bash cancel",
		description: "Stop a background bash job by its id and return its output so far.",
		parameters: Type.Object({ job: Type.String({ description: "Job id returned by a background bash call" }) }),
		async execute(_toolCallId, { job: id }) {
			const job = jobs.get(id);
			if (!job) throw new Error(`No running background job: ${id}`);
			job.cancelled = true;
			job.controller.abort();
			return { content: [{ type: "text", text: await job.done }], details: undefined };
		},
	});

	pi.on("session_shutdown", () => {
		for (const job of jobs.values()) {
			job.cancelled = true;
			job.controller.abort();
		}
	});
}
