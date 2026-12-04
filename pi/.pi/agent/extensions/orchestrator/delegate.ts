/** The two high-level entry points shared by tools and slash commands. */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DEFAULT_TOOLS, MAX_WORKERS, PI_BIN } from "./config.ts";
import { requireWorker, setFocused, workers } from "./state.ts";
import { reapSettledWorkers, spawnWorker, startWorker } from "./worker.ts";
import { createWorktree, resolveRepo } from "./worktree.ts";

const execFileAsync = promisify(execFile);

export interface SpawnOptions {
	slug: string;
	task: string;
	repo?: string;
	base?: string;
	branch?: string;
	tools?: string;
	/** Model pattern or provider/id, passed to the worker as --model (default: pi's default model). */
	model?: string;
}

/** Runs a pi CLI invocation, rejecting on nonzero exit (mirrors execFile). */
export type PiRunner = (args: string[]) => Promise<{ stdout: string }>;

// `--model` patterns resolve against pi's bundled global catalog, which happily lands on providers the
// manager has no credentials for ("sonnet:high" -> amazon-bedrock) and the worker dies at startup with
// the slug still registered. Resolve against --list-models (the providers this session can actually
// use) instead, and pass the child a fully-qualified provider/id so it cannot re-resolve more widely.
export function createSessionModelResolver(run: PiRunner): (model: string) => Promise<string> {
	return async (model) => {
		const suffix = /:[^/:]+$/.exec(model)?.[0] ?? ""; // --list-models does fuzzy matching only: no globs, no :thinking
		const base = model.slice(0, model.length - suffix.length);
		if (!base) throw new Error(`model "${model}" has no model id`);
		const listing = await run(["--list-models", base])
			.then((r) => r.stdout)
			.catch(() => "");
		const row = listing
			.split("\n")
			.find((line) => line.trim() && !line.startsWith("provider") && !line.startsWith("No models"));
		if (!row)
			throw new Error(`model "${model}" matches no model available to this session (\`pi --list-models\` for what is)`);
		const [provider, id] = row.trim().split(/\s{2,}/);
		try {
			await run(["auth", "check", "--provider", provider, "--model", id]);
		} catch (error) {
			const status = ((error as { stdout?: string }).stdout ?? "unreachable").trim().split("\n")[0];
			throw new Error(
				`model "${model}" resolves to ${provider}/${id}, but provider "${provider}" is not usable (${status}); ` +
					"pick a model from `pi --list-models` or omit model for the default",
			);
		}
		return `${provider}/${id}${suffix}`;
	};
}

const resolveSessionModel = createSessionModelResolver((args) =>
	execFileAsync(PI_BIN, args, { timeout: 30000 }) as unknown as Promise<{ stdout: string }>,
);

export async function spawnDelegated(ctx: ExtensionContext, options: SpawnOptions): Promise<string> {
	let model = options.model;
	if (model) model = await resolveSessionModel(model);
	const slug = options.slug
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/^-|-$/g, "");
	if (!slug) throw new Error("slug must contain letters or digits");
	if (workers.has(slug)) throw new Error(`worker "${slug}" already exists`);
	let cleaned: string[] = [];
	if (workers.size >= MAX_WORKERS) {
		const reap = await reapSettledWorkers();
		cleaned = reap.reaped;
		if (workers.size >= MAX_WORKERS) {
			const kept = reap.kept.map((entry) => `${entry.name} (${entry.reason})`).join(", ");
			throw new Error(
				[
					`worker limit reached (${MAX_WORKERS})`,
					kept ? `; kept ${kept}` : "",
					"; stop one first",
				].join(""),
			);
		}
	}

	const repo = await resolveRepo(options.repo, ctx.cwd);
	const worktree = await createWorktree(repo, slug, options.base, options.branch);
	const worker = spawnWorker(
		slug,
		repo,
		worktree.worktree,
		worktree.branch,
		options.tools ?? DEFAULT_TOOLS,
		model,
	);
	await startWorker(worker, options.task);

	return [
		`worker ${slug}: ${worker.state}${worker.error ? ` (${worker.error})` : ""}`,
		`branch ${worktree.branch} @ ${worktree.head}`,
		cleaned.length > 0 ? `freed the ${MAX_WORKERS}-worker limit by cleaning up ${cleaned.join(", ")}` : "",
		`worktree ${worktree.worktree}`,
		worker.sessionFile ? `session ${worker.sessionFile}` : "",
		`worker_wait "${slug}" blocks until it finishes; worker_follow "${slug}" mirrors its live output`,
	]
		.filter(Boolean)
		.join("\n");
}

/** Point the widget (and optionally a tmux pane) at one worker's live output. */
export async function followWorker(name: string, wantPane: boolean): Promise<string> {
	const worker = requireWorker(name);
	setFocused(name);
	if (wantPane && process.env.TMUX) {
		await execFileAsync(
			"tmux",
			["split-window", "-h", "-l", "50%", "-c", worker.worktree, `tail -n 200 -f '${worker.transcript}'`],
			{ timeout: 10000 },
		);
		return `following ${name} in a tmux pane; transcript ${worker.transcript}`;
	}
	return `following ${name} in the widget; transcript ${worker.transcript} (outside pi: tail -f '${worker.transcript}')`;
}
