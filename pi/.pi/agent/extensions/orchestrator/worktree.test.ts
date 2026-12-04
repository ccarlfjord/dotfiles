import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { checkWorktree, createWorktree, dirtyEntries, removeWorktree } from "./worktree.ts";

const exec = promisify(execFile);
const created: string[] = [];

async function tempRepo(): Promise<string> {
	const repo = await mkdtemp(path.join(tmpdir(), "orchestrator-worktree-"));
	created.push(repo);
	await exec("git", ["init", "-q", "-b", "main", repo]);
	await exec("git", ["-C", repo, "config", "user.email", "test@example.com"]);
	await exec("git", ["-C", repo, "config", "user.name", "test"]);
	await writeFile(path.join(repo, "tracked.txt"), "one\n");
	await exec("git", ["-C", repo, "add", "."]);
	await exec("git", ["-C", repo, "commit", "-qm", "init"]);
	return repo;
}

afterEach(async () => {
	for (const dir of created.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("dirtyEntries", () => {
	it("is empty for a clean status", () => {
		expect(dirtyEntries("")).toEqual([]);
		expect(dirtyEntries("\n")).toEqual([]);
	});

	it("lists modified and untracked entries", () => {
		expect(dirtyEntries(" M tracked.txt\n?? scratch.md")).toEqual([" M tracked.txt", "?? scratch.md"]);
	});
});

describe("checkWorktree", () => {
	it("calls a worktree with committed work removable", async () => {
		const repo = await tempRepo();
		const { worktree } = await createWorktree(repo, "worker-a", undefined, undefined);
		await writeFile(path.join(worktree, "tracked.txt"), "two\n");
		await exec("git", ["-C", worktree, "commit", "-qam", "work"]);

		expect(await checkWorktree(repo, worktree)).toEqual({ removable: true, reason: "clean" });
		expect(await removeWorktree(repo, worktree)).toBeUndefined();
	});

	it("keeps an uncommitted change, and names it in the reason", async () => {
		const repo = await tempRepo();
		const { worktree } = await createWorktree(repo, "worker-b", undefined, undefined);
		await writeFile(path.join(worktree, "scratch.md"), "wip\n");

		const check = await checkWorktree(repo, worktree);
		expect(check.removable).toBe(false);
		expect(check.reason).toMatch(/1 uncommitted change\(s\): \?\? scratch\.md/);
		await expect(removeWorktree(repo, worktree)).rejects.toThrow();
	});

	it("removes a dirty worktree when forced, keeping the branch", async () => {
		const repo = await tempRepo();
		const { worktree, branch } = await createWorktree(repo, "worker-c", undefined, undefined);
		await writeFile(path.join(worktree, "scratch.md"), "wip\n");

		await removeWorktree(repo, worktree, true);
		expect((await exec("git", ["-C", repo, "branch", "--list", branch])).stdout).toContain(branch);
	});

	it("treats an already deleted worktree directory as removable", async () => {
		const repo = await tempRepo();
		const { worktree } = await createWorktree(repo, "worker-d", undefined, undefined);
		await rm(worktree, { recursive: true, force: true });

		expect((await checkWorktree(repo, worktree)).removable).toBe(true);
		await removeWorktree(repo, worktree);
		expect((await exec("git", ["-C", repo, "worktree", "list"])).stdout).not.toContain(worktree);
	});
});
