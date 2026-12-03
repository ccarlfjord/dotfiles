/**
 * Per-process worker registry plus the hooks the entry point installs: a widget repaint
 * signal, a way to wake the manager when a worker settles, and usage recording into the
 * manager's session so the footer counts worker tokens and cost.
 */

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { UsageRecord } from "@earendil-works/pi-coding-agent";

export type WorkerState = "starting" | "working" | "idle" | "stopped" | "error";

export interface Pending {
	resolve: (value: Record<string, unknown>) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
}

export interface Worker {
	name: string;
	repo: string;
	worktree: string;
	branch: string;
	proc: ChildProcessWithoutNullStreams;
	state: WorkerState;
	currentTool?: { name: string; summary: string; startedAt: number };
	lastText: string;
	streamingText: string;
	log: string[];
	stderr: string[];
	transcript: string;
	sessionId?: string;
	sessionFile?: string;
	cost: number;
	tokensIn: number;
	tokensOut: number;
	turns: number;
	startedAt: number;
	lastEventAt: number;
	autoApprovals: number;
	error?: string;
	pending: Map<string, Pending>;
	/** Resolved by worker_wait; fired on settle and on process exit. */
	waiters: Set<() => void>;
}

/**
 * Mutable state lives on globalThis so it survives /reload: the extension module is
 * re-evaluated, but the worker child processes and their event pumps keep running in
 * this process, and the reloaded instance must re-adopt them.
 */
interface Shared {
	workers: Map<string, Worker>;
	focused: string | undefined;
	repaintHook: (() => void) | undefined;
	notifyHook: ((text: string) => void) | undefined;
	appendUsageHook: ((record: UsageRecord) => void) | undefined;
}

const SHARED_KEY = "__pi_orchestrator_state";
const shared = (((globalThis as Record<string, unknown>)[SHARED_KEY] ??= {
	workers: new Map<string, Worker>(),
	focused: undefined,
	repaintHook: undefined,
	notifyHook: undefined,
	appendUsageHook: undefined,
}) as unknown) as Shared;

export const workers = shared.workers;

/** Worker whose live output the widget mirrors; empty shows the one-line summary instead. */
export function setFocused(name: string | undefined): void {
	shared.focused = name;
}

export function clearFocus(name: string): void {
	if (shared.focused === name) shared.focused = undefined;
}

export function focusedWorker(): Worker | undefined {
	return shared.focused ? workers.get(shared.focused) : undefined;
}

export function isFocused(worker: Worker): boolean {
	return shared.focused === worker.name;
}

export function setRepaintHook(hook: () => void): void {
	shared.repaintHook = hook;
}

export function requestRepaint(): void {
	shared.repaintHook?.();
}

export function setNotifyHook(hook: (text: string) => void): void {
	shared.notifyHook = hook;
}

export function notifyManager(text: string): void {
	shared.notifyHook?.(text);
}

export function setAppendUsageHook(hook: (record: UsageRecord) => void): void {
	shared.appendUsageHook = hook;
}

/** Best effort: after /reload a stale instance's pump must not fail on a dead pi binding. */
export function recordUsage(record: UsageRecord): void {
	try {
		shared.appendUsageHook?.(record);
	} catch {
		// The reloaded instance re-registers the hook on session_start; dropping one
		// usage record costs less than crashing the worker's event pump.
	}
}

export function requireWorker(name: string): Worker {
	const worker = workers.get(name);
	if (!worker) {
		const known = Array.from(workers.keys()).join(", ") || "none";
		throw new Error(`unknown worker "${name}". Known: ${known}`);
	}
	return worker;
}

export function busyWorkers(): Worker[] {
	return Array.from(workers.values()).filter(
		(worker) => worker.state === "working" || worker.state === "starting",
	);
}
