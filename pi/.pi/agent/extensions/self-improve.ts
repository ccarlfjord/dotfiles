import type { ExtensionAPI, ToolExecutionEndEvent } from "@earendil-works/pi-coding-agent";

const NUDGE = `A tool call just failed. If the failure revealed a reusable gotcha (something that took more than an obvious one-line fix to work out), load the self-improvement skill and record it there so future sessions don't repeat it. If the cause was trivial (typo, wrong path, missing arg), ignore this message and move on.`;

// Only tool classes whose quirks are worth documenting; bash/read failures are
// mostly transient and would make the nudge noise.
function worthCapturing(toolName: string): boolean {
	return toolName === "codemode" || toolName.startsWith("mcp__") || toolName.includes("__mcp__");
}

function errorText(result: unknown): string {
	if (result == null) return "";
	if (typeof result === "string") return result;
	const r = result as { content?: { type?: string; text?: string }[]; output?: unknown };
	if (Array.isArray(r.content)) {
		return r.content.map((c) => (typeof c?.text === "string" ? c.text : "")).join("\n");
	}
	return String(r.output ?? "");
}

export default function (pi: ExtensionAPI) {
	// One nudge per tool name per session: the first failure is when the agent
	// still has the error in context; later ones from the same tool would only
	// repeat the reminder.
	const nudged = new Set<string>();

	pi.on("tool_execution_end", async (event: ToolExecutionEndEvent) => {
		if (!event.isError) return;
		// durationMs is absent when the tool never ran (blocked/aborted calls
		// also arrive here as error results).
		if (event.durationMs === undefined) return;
		const text = errorText(event.result);
		if (/abort|cancel|user interrupted/i.test(text)) return;
		if (!worthCapturing(event.toolName) || nudged.has(event.toolName)) return;
		nudged.add(event.toolName);
		pi.sendMessage(
			{
				customType: "self-improve",
				content: `${NUDGE}\n(failed tool: ${event.toolName})`,
				display: true,
			},
			{ deliverAs: "steer" },
		);
	});
}
