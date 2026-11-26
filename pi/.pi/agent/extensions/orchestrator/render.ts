/** The manager's worker strip: one line per worker, plus the followed worker's live text. */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { STATUS_KEY, WIDGET_KEY } from "./config.ts";
import { workerLine } from "./format.ts";
import { workers } from "./state.ts";

export function renderWidget(ctx: ExtensionContext | undefined): void {
	if (!ctx || ctx.mode !== "tui") return;
	const list = Array.from(workers.values());
	if (list.length === 0) {
		ctx.ui.setWidget(WIDGET_KEY, undefined);
		ctx.ui.setStatus(STATUS_KEY, undefined);
		return;
	}
	const active = list.filter((worker) => worker.state === "working" || worker.state === "starting").length;
	ctx.ui.setStatus(STATUS_KEY, `${active}/${list.length} workers busy`);
	const lines = list.map((worker) => workerLine(worker));
	// Bottom bar: below the editor, above the footer — the worker strip lives with the status chrome.
	// The string-array widget form pads lines; the Text component with 0 padding sits flush left.
	ctx.ui.setWidget(WIDGET_KEY, () => new Text(lines.join("\n"), 0, 0), { placement: "belowEditor" });
}
