import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type Job = {
  id: number;
  prompt: string;
  /** undefined for one-off jobs */
  everyMinutes?: number;
  /** epoch ms of the next fire */
  nextFire: number;
  timer?: ReturnType<typeof setTimeout>;
};

const STORE_DIR = join(homedir(), ".pi", "agent");

function storePath(sessionId: string | undefined): string {
  // Per-session store: concurrent pi sessions (tmux!) must not clobber each
  // other's jobs. The legacy shared file is only read as a fallback on first
  // run of a session with no id yet.
  return sessionId
    ? join(STORE_DIR, `periodic-checks-${sessionId}.json`)
    : join(STORE_DIR, "periodic-checks.json");
}

const jobs: Job[] = [];
let nextId = 1;
let sessionId: string | undefined;

function parseAt(at: string): number | undefined {
  const d = new Date(at);
  if (!Number.isNaN(d.getTime())) return d.getTime();
  // "HH:MM" -> today, or tomorrow if already past
  const m = /^(\d{1,2}):(\d{2})$/.exec(at.trim());
  if (!m) return undefined;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return undefined;
  const t = new Date();
  t.setHours(h, min, 0, 0);
  if (t.getTime() <= Date.now()) t.setDate(t.getDate() + 1);
  return t.getTime();
}

function fmt(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    weekday: "short", hour: "2-digit", minute: "2-digit",
  });
}

function loadJobs(sid: string | undefined): void {
  const path = storePath(sid);
  let raw: Job[] = [];
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
    if (!Array.isArray(raw)) raw = [];
  } catch {
    // Corrupt store: keep it around for forensics, start clean.
    if (existsSync(path)) {
      try { renameSync(path, `${path}.corrupt`); } catch { /* non-fatal */ }
    }
    // First run of a per-session store: adopt the legacy shared file, exactly
    // once (renamed away so concurrent sessions do not all import it).
    const legacy = join(STORE_DIR, "periodic-checks.json");
    if (sid && existsSync(legacy)) {
      try {
        raw = JSON.parse(readFileSync(legacy, "utf8"));
        if (!Array.isArray(raw)) raw = [];
        renameSync(legacy, `${legacy}.imported`);
      } catch { raw = []; }
    }
  }
  jobs.length = 0;
  for (const j of raw) {
    if (typeof j.id !== "number" || typeof j.prompt !== "string" || typeof j.nextFire !== "number") continue;
    jobs.push({ ...j });
  }
  nextId = jobs.reduce((max, j) => Math.max(max, j.id), 0) + 1;
}

export default function (pi: ExtensionAPI) {
  function persist() {
    const serializable = jobs.map(({ id, prompt, everyMinutes, nextFire }) => ({
      id, prompt, everyMinutes, nextFire,
    }));
    try {
      writeFileSync(storePath(sessionId), JSON.stringify(serializable, null, 2));
    } catch { /* non-fatal */ }
  }

  function fire(job: Job, lateMinutes?: number) {
    const late = lateMinutes !== undefined && lateMinutes > 1
      ? ` (fired ${Math.round(lateMinutes)} min late)`
      : "";
    const due = job.everyMinutes ? "" : ` (was due ${fmt(job.nextFire)})`;
    try {
      pi.sendUserMessage(`Scheduled check #${job.id}${late}${due}: ${job.prompt}`, {
        deliverAs: "followUp",
      });
    } catch {
      // Delivery failed: keep the job so it is not lost; it re-fires on the
      // next arm. Recurring jobs get their nextFire bumped below regardless.
      if (job.everyMinutes) {
        job.nextFire = Math.max(job.nextFire + job.everyMinutes * 60_000, Date.now() + 60_000);
        arm(job);
        persist();
      }
      return;
    }
    if (job.everyMinutes) {
      job.nextFire = Math.max(
        job.nextFire + job.everyMinutes * 60_000,
        Date.now() + job.everyMinutes * 60_000,
      );
      arm(job);
    } else {
      jobs.splice(jobs.indexOf(job), 1);
    }
    persist();
  }

  function arm(job: Job) {
    if (job.timer) clearTimeout(job.timer);
    job.timer = setTimeout(() => {
      const lateMinutes = (Date.now() - job.nextFire) / 60_000;
      fire(job, lateMinutes);
    }, Math.max(0, job.nextFire - Date.now()));
  }

  function addJob(prompt: string, everyMinutes: number | undefined, nextFire: number): Job {
    jobs.push({ id: nextId++, prompt, everyMinutes, nextFire });
    const job = jobs[jobs.length - 1];
    arm(job);
    persist();
    return job;
  }

  function findDuplicate(prompt: string, nextFire: number): Job | undefined {
    // Same prompt within a 2-minute window of the same fire time is a double.
    return jobs.find(
      (j) => j.prompt === prompt && Math.abs(j.nextFire - nextFire) < 120_000,
    );
  }

  pi.on("session_start", (_event, ctx) => {
    sessionId = ctx?.sessionManager?.getSessionId?.() ?? sessionId;
    loadJobs(sessionId);
    // Restore: recurring jobs arm immediately; overdue one-offs fire late with
    // a note instead of being silently dropped.
    for (const job of [...jobs]) {
      if (!job.everyMinutes && job.nextFire <= Date.now()) {
        const lateMinutes = (Date.now() - job.nextFire) / 60_000;
        jobs.splice(jobs.indexOf(job), 1);
        fire({ ...job }, lateMinutes);
      } else {
        arm(job);
      }
    }
    persist();
  });

  pi.registerTool({
    name: "schedule_check",
    label: "Schedule Check",
    description:
      "Schedule a future or recurring check. Give exactly one of `at` (ISO date-time or HH:MM, one-off) " +
      "or `in_minutes` (one-off delay). Add `every_minutes` to make it recur. The prompt is sent to the agent when it fires.",
    promptGuidelines: [
      "Use schedule_check when the user asks for a check at a specific time (\"at 14:30\") or on a recurring basis (\"every 30 minutes\").",
    ],
    parameters: Type.Object({
      prompt: Type.String({ description: "What the agent should check when it fires" }),
      at: Type.Optional(Type.String({ description: "One-off fire time: ISO date-time or HH:MM (local)" })),
      in_minutes: Type.Optional(Type.Number({ description: "One-off delay in minutes" })),
      every_minutes: Type.Optional(Type.Number({ description: "If set, the check repeats at this interval" })),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      sessionId = ctx?.sessionManager?.getSessionId?.() ?? sessionId;
      let nextFire: number | undefined;
      if (params.at !== undefined && params.in_minutes === undefined) {
        nextFire = parseAt(params.at);
        if (nextFire === undefined) {
          return { content: [{ type: "text", text: `Could not parse time: ${params.at}` }], details: { ok: false } };
        }
      } else if (params.in_minutes !== undefined && params.at === undefined) {
        nextFire = Date.now() + params.in_minutes * 60_000;
      } else {
        return { content: [{ type: "text", text: "Give exactly one of `at` or `in_minutes`." }], details: { ok: false } };
      }

      const dup = findDuplicate(params.prompt, nextFire);
      if (dup) {
        return {
          content: [{ type: "text", text: `Duplicate of check #${dup.id} (${fmt(dup.nextFire)}): "${dup.prompt}". Not scheduled again.` }],
          details: { ok: false, id: dup.id },
        };
      }

      const job = addJob(params.prompt, params.every_minutes, nextFire);
      const recur = job.everyMinutes ? ` (repeats every ${job.everyMinutes} min)` : "";
      const text = `Scheduled check #${job.id} for ${fmt(job.nextFire)}${recur}: "${job.prompt}"`;
      return { content: [{ type: "text", text }], details: { ok: true, id: job.id, nextFire: job.nextFire } };
    },
  });

  pi.registerTool({
    name: "cancel_check",
    label: "Cancel Check",
    description:
      "Cancel scheduled checks. Give `id` (numeric) or `prompt` (substring match), or neither to cancel ALL checks.",
    parameters: Type.Object({
      id: Type.Optional(Type.Number({ description: "Id of the check to cancel" })),
      prompt: Type.Optional(Type.String({ description: "Cancel all checks whose prompt contains this substring" })),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      sessionId = ctx?.sessionManager?.getSessionId?.() ?? sessionId;
      const targets = jobs.filter(
        (j) =>
          (params.id !== undefined && j.id === params.id) ||
          (params.prompt !== undefined && j.prompt.includes(params.prompt)) ||
          (params.id === undefined && params.prompt === undefined),
      );
      if (targets.length === 0) {
        const text = "No matching scheduled checks.";
        return { content: [{ type: "text", text }], details: { ok: false } };
      }
      for (const j of targets) {
        if (j.timer) clearTimeout(j.timer);
        jobs.splice(jobs.indexOf(j), 1);
      }
      persist();
      const text = `Cancelled ${targets.length} check(s): ${targets.map((j) => `#${j.id} "${j.prompt}"`).join(", ")}`;
      return { content: [{ type: "text", text }], details: { ok: true } };
    },
  });

  pi.registerTool({
    name: "list_checks",
    label: "List Checks",
    description: "List scheduled checks for this session.",
    parameters: Type.Object({}),
    async execute(_id, _params, _signal, _onUpdate, ctx) {
      sessionId = ctx?.sessionManager?.getSessionId?.() ?? sessionId;
      if (jobs.length === 0) {
        return { content: [{ type: "text", text: "No scheduled checks." }], details: { ok: true, jobs: [] } };
      }
      const lines = jobs
        .slice()
        .sort((a, b) => a.nextFire - b.nextFire)
        .map((j) => `#${j.id}  ${fmt(j.nextFire)}${j.everyMinutes ? `  every ${j.everyMinutes}m` : ""}  — ${j.prompt}`);
      return {
        content: [{ type: "text", text: lines.join("\n") }],
        details: {
          ok: true,
          jobs: jobs.map(({ id, prompt, everyMinutes, nextFire }) => ({ id, prompt, everyMinutes, nextFire })),
        },
      };
    },
  });

  pi.registerCommand("checks", {
    description: "List scheduled checks",
    handler: async (_args, ctx) => {
      if (jobs.length === 0) {
        ctx.ui.notify("No scheduled checks", "info");
        return;
      }
      const lines = jobs
        .slice()
        .sort((a, b) => a.nextFire - b.nextFire)
        .map((j) => `#${j.id}  ${fmt(j.nextFire)}${j.everyMinutes ? `  every ${j.everyMinutes}m` : ""}  — ${j.prompt}`);
      ctx.ui.notify(lines.join("\n"), "info");
    },
  });
}
