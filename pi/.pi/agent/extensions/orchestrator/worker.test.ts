import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { AUTH_EXTENSIONS, DEFAULT_TOOLS } from "./config.ts";
import { workers, type Worker, type WorkerState } from "./state.ts";
import { reapSettledWorkers, workerArgs } from "./worker.ts";
import { createWorktree } from "./worktree.ts";

const exec = promisify(execFile);
const created: string[] = [];

afterEach(async () => {
	workers.clear();
	for (const dir of created.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tempRepo(): Promise<string> {
	const repo = await mkdtemp(path.join(tmpdir(), "orchestrator-reap-"));
	created.push(repo);
	await exec("git", ["init", "-q", "-b", "main", repo]);
	await exec("git", ["-C", repo, "config", "user.email", "test@example.com"]);
	await exec("git", ["-C", repo, "config", "user.name", "test"]);
	await writeFile(path.join(repo, "tracked.txt"), "one\n");
	await exec("git", ["-C", repo, "add", "."]);
	await exec("git", ["-C", repo, "commit", "-qm", "init"]);
	return repo;
}

/** Stand-in child process: the fake exits as soon as shutdown asks, so no real worker is spawned. */
const fakeProc = {
	stdin: { writable: true, write() {}, end() {} },
	once(event: string, listener: () => void) {
		if (event === "exit") setTimeout(listener, 0);
	},
	kill() {},
	stdout: null,
	stderr: null,
};

function settled(name: string, repo: string, worktree: string, state: WorkerState): Worker {
	return {
		name,
		repo,
		worktree,
		branch: name,
		proc: fakeProc,
		state,
		lastText: "",
		streamingText: "",
		log: [],
		stderr: [],
		transcript: "",
		cost: 0,
		tokensIn: 0,
		tokensOut: 0,
		turns: 0,
		startedAt: Date.now(),
		lastEventAt: Date.now(),
		autoApprovals: 0,
		pending: new Map(),
		waiters: new Set(),
	} as unknown as Worker;
}

describe("reapSettledWorkers", () => {
	it("frees slots from settled workers with clean worktrees and reports the ones holding work", async () => {
		const repo = await tempRepo();
		const clean = await createWorktree(repo, "clean", undefined, undefined);
		const dirty = await createWorktree(repo, "dirty", undefined, undefined);
		const busy = await createWorktree(repo, "busy", undefined, undefined);
		await writeFile(path.join(dirty.worktree, "scratch.md"), "wip\n");

		workers.set("clean", settled("clean", repo, clean.worktree, "idle"));
		workers.set("dirty", settled("dirty", repo, dirty.worktree, "error"));
		workers.set("busy", settled("busy", repo, busy.worktree, "working"));

		const report = await reapSettledWorkers();

		expect(report.reaped).toEqual(["clean"]);
		expect(report.kept).toEqual([{ name: "dirty", reason: "1 uncommitted change(s): ?? scratch.md" }]);
		expect(Array.from(workers.keys())).toEqual(["dirty", "busy"]);
		expect((await exec("git", ["-C", repo, "worktree", "list"])).stdout).not.toContain(clean.worktree);
	});
});

describe("workerArgs", () => {
	const toolsValue = (args: string[]): string[] => args[args.indexOf("--tools") + 1].split(",");

	it("loads only the MCP stack and codemode extensions on the default tools, without a model flag", () => {
		const args = workerArgs("scout", DEFAULT_TOOLS);
		expect(args).toEqual([
			"--mode",
			"rpc",
			"--name",
			"scout",
			"--tools",
			DEFAULT_TOOLS,
			"--no-extensions",
			"-e",
			"builtin:mcp",
			"-e",
			"builtin:codemode",
			...AUTH_EXTENSIONS.flatMap((extension) => ["-e", extension]),
			"--approve",
		]);
		expect(args).not.toContain("--model");
	});

	it("keeps codemode reachable through a custom allowlist", () => {
		expect(toolsValue(workerArgs("scout", "read,bash"))).toEqual(["read", "bash", "codemode"]);
	});

	it("drops codemode and the opt-out entry when -codemode is passed", () => {
		expect(toolsValue(workerArgs("scout", "read,bash,-codemode"))).toEqual(["read", "bash"]);
	});

	it("adds +codemode to a delta-style allowlist instead of mixing entry styles", () => {
		expect(toolsValue(workerArgs("scout", "+grep,-write"))).toEqual(["+grep", "-write", "+codemode"]);
		expect(toolsValue(workerArgs("scout", "+grep,-write,-codemode"))).toEqual(["+grep", "-write"]);
	});

	it("appends --model only when a model is given", () => {
		const args = workerArgs("scout", DEFAULT_TOOLS, "baseten/GLM-5.2");
		expect(args.slice(-2)).toEqual(["--model", "baseten/GLM-5.2"]);
	});
});
