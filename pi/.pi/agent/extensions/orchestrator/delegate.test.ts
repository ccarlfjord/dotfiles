import { describe, expect, it } from "vitest";
import { createSessionModelResolver, type PiRunner } from "./delegate.ts";

const LISTING = [
	"provider  model                  context  max-out  thinking  images",
	"baseten   zai-org/GLM-5.2        1.0M     262.1K   yes       no",
	"baseten   zai-org/GLM-5.3-Flash  1.0M     131.1K   yes       yes",
].join("\n");

/** Runner whose pi CLI knows only the baseten catalog above; auth fails for other providers. */
function fakeRunner(authedProviders = ["baseten"]): PiRunner & { calls: string[][] } {
	const calls: string[][] = [];
	const run = (async (args: string[]) => {
		calls.push(args);
		const [command, pattern] = args;
		if (command === "--list-models") {
			// Real fuzzy matching matches every "/"-separated part of the pattern anywhere in the row.
			const parts = (pattern ?? "").toLowerCase().split("/");
			const rows = LISTING.split("\n").filter(
				(line) => !line.startsWith("provider") && parts.every((part) => line.toLowerCase().includes(part)),
			);
			return { stdout: rows.length > 0 ? ["provider  model", ...rows].join("\n") : `No models matching "${pattern}"` };
		}
		const provider = args[args.indexOf("--provider") + 1];
		if (!authedProviders.includes(provider)) {
			const error = new Error(`auth check failed for ${provider}`) as Error & { stdout?: string };
			error.stdout = "not_ready\n";
			throw error;
		}
		return { stdout: "ready\n" };
	}) as PiRunner & { calls: string[][] };
	run.calls = calls;
	return run;
}

describe("createSessionModelResolver", () => {
	it("qualifies a fuzzy pattern with its provider and auth-checks it", async () => {
		const run = fakeRunner();
		expect(await createSessionModelResolver(run)("glm")).toBe("baseten/zai-org/GLM-5.2");
		expect(run.calls[1]).toEqual(["auth", "check", "--provider", "baseten", "--model", "zai-org/GLM-5.2"]);
	});

	it("keeps an explicit provider/id and the thinking suffix", async () => {
		const run = fakeRunner();
		expect(await createSessionModelResolver(run)("baseten/zai-org/GLM-5.3-Flash:high")).toBe(
			"baseten/zai-org/GLM-5.3-Flash:high",
		);
	});

	it("appends the suffix to a fuzzy match", async () => {
		expect(await createSessionModelResolver(fakeRunner())("glm:high")).toBe("baseten/zai-org/GLM-5.2:high");
	});

	it("rejects a pattern outside the session's models before any auth check", async () => {
		const run = fakeRunner();
		await expect(createSessionModelResolver(run)("sonnet:high")).rejects.toThrow(
			/sonnet:high.*no model available to this session/,
		);
		expect(run.calls).toHaveLength(1);
	});

	it("rejects a provider without credentials", async () => {
		const run = fakeRunner([]);
		await expect(createSessionModelResolver(run)("glm")).rejects.toThrow(/provider "baseten" is not usable \(not_ready\)/);
	});

	it("rejects a suffix-only pattern", async () => {
		await expect(createSessionModelResolver(fakeRunner())(":high")).rejects.toThrow(/has no model id/);
	});
});
