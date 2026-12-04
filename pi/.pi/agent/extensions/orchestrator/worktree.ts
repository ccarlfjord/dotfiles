/** Git plumbing: resolve the repo behind a path and carve out a per-worker worktree. */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import * as path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function git(args: string[], cwd: string): Promise<string> {
	const { stdout } = await execFileAsync("git", args, { cwd, timeout: 30000 });
	return stdout.trim();
}

export async function resolveRepo(candidate: string | undefined, cwd: string): Promise<string> {
	const start = candidate ? path.resolve(cwd, candidate) : cwd;
	return git(["rev-parse", "--show-toplevel"], start);
}

export interface Worktree {
	worktree: string;
	branch: string;
	head: string;
}

export interface Removability {
	removable: boolean;
	reason: string;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Entries in `git status --porcelain`; any of them makes `git worktree remove` refuse. */
export function dirtyEntries(porcelain: string): string[] {
	return porcelain.split("\n").filter((line) => line.trim().length > 0);
}

/**
 * Whether `git worktree remove` would succeed. Cleanup asks first so it can report why it kept
 * a worktree instead of failing at the removal.
 */
export async function checkWorktree(repo: string, worktree: string): Promise<Removability> {
	if (!existsSync(worktree)) return { removable: true, reason: "directory already gone" };
	let porcelain: string;
	try {
		porcelain = await git(["status", "--porcelain"], worktree);
	} catch (error) {
		return { removable: false, reason: `git status failed: ${message(error)}` };
	}
	const dirty = dirtyEntries(porcelain);
	if (dirty.length === 0) return { removable: true, reason: "clean" };
	const shown = dirty.slice(0, 3).join(", ");
	return {
		removable: false,
		reason: `${dirty.length} uncommitted change(s): ${shown}${dirty.length > 3 ? ", ..." : ""}`,
	};
}

/** `force` discards local changes in the worktree; the branch and its commits always survive. */
export async function removeWorktree(repo: string, worktree: string, force = false): Promise<void> {
	if (!existsSync(worktree)) {
		await git(["worktree", "prune"], repo);
		return;
	}
	await git(["worktree", "remove", ...(force ? ["--force"] : []), worktree], repo);
}

export async function createWorktree(
	repo: string,
	slug: string,
	base: string | undefined,
	branchOverride: string | undefined,
): Promise<Worktree> {
	const worktree = path.join(repo, ".worktrees", slug);
	if (existsSync(worktree)) throw new Error(`worktree already exists: ${worktree}`);
	const branch = branchOverride ?? slug;
	const start = base ?? "HEAD";
	try {
		await git(["worktree", "add", worktree, "-b", branch, start], repo);
	} catch {
		// Branch already exists: attach the worktree to it instead of failing the spawn.
		await git(["worktree", "add", worktree, branch], repo);
	}
	const head = await git(["rev-parse", "--short", "HEAD"], worktree);
	return { worktree, branch, head };
}
