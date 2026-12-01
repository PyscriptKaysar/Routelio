/**
 * Can the model read formatting off an engine screenshot? (plans/06 step 1)
 *
 * Takes a screenshot of each named window through the engine's /screenshot,
 * asks the model whether a given piece of text is bold / italic, several
 * times, and compares with what's expected. Saves each screenshot next to
 * the cost of reading it, so a human can look too.
 *
 * Reason it's a script and not a unit test: it needs a running engine, real
 * windows and an API key. Re-run it when switching models (Qwen-VL etc.).
 *
 * Run (engine running, windows open):
 *   npx tsx tests/probe-vision.ts "<window>=plain" "<window>=bold,italic" [--text "quotation : 3000"] [--runs 3] [--out <dir>]
 * A case may name a saved .png instead of a window.
 */

import "dotenv/config";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { completeSimple, type Api, type Model } from "@mariozechner/pi-ai";
import { chatModel, requireApiKey } from "../src/agent.js";

const ENGINE = `http://127.0.0.1:${process.env.ROUTELIO_ENGINE_PORT ?? "3041"}`;

interface Case {
	window: string;
	bold: boolean;
	italic: boolean;
}

function parseArgs(argv: string[]) {
	const cases: Case[] = [];
	let text = "quotation : 3000";
	let runs = 3;
	let out = "";
	let modelId = chatModel.id;
	let reasoning: "minimal" | "low" | "medium" | "high" = "low";
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--text") text = argv[++i];
		else if (a === "--model") modelId = argv[++i];
		else if (a === "--reasoning") reasoning = argv[++i] as typeof reasoning;
		else if (a === "--runs") runs = Number(argv[++i]);
		else if (a === "--out") out = argv[++i];
		else {
			const eq = a.lastIndexOf("=");
			if (eq < 0) throw new Error(`expected "<window>=plain|bold|italic|bold,italic", got "${a}"`);
			const want = a.slice(eq + 1).split(",");
			cases.push({ window: a.slice(0, eq), bold: want.includes("bold"), italic: want.includes("italic") });
		}
	}
	if (cases.length === 0) throw new Error("name at least one window");
	return { cases, text, runs, out, modelId, reasoning };
}

async function screenshot(window: string): Promise<{ png: string; width: number; height: number; windowName: string }> {
	// A saved screenshot (a recorded case) instead of a live window.
	if (window.toLowerCase().endsWith(".png")) {
		return { png: readFileSync(window).toString("base64"), width: 0, height: 0, windowName: window };
	}
	const res = await fetch(`${ENGINE}/screenshot`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ window }),
	});
	const body = (await res.json()) as { png?: string; width?: number; height?: number; windowName?: string; error?: string };
	if (!res.ok || !body.png) throw new Error(`screenshot of "${window}" failed (${res.status}): ${body.error ?? "no image"}`);
	return { png: body.png, width: body.width ?? 0, height: body.height ?? 0, windowName: body.windowName ?? window };
}

// Reason: neutral wording. It must not hint that formatting is expected.
function question(text: string): string {
	return [
		`This is a screenshot of a window. Find the text "${text}".`,
		"How is that text formatted? Look closely at the strokes and the slant.",
		'Reply with one JSON object and nothing else: {"found": true|false, "bold": true|false, "italic": true|false}',
	].join("\n");
}

async function main() {
	const { cases, text, runs, out, modelId, reasoning } = parseArgs(process.argv.slice(2));
	const apiKey = requireApiKey();
	// Reason: a local copy that accepts images; the agent's own model config
	// changes in step 3, once this probe says it's worth it. Another --model
	// keeps mini's prices, so its dollar figures are only indicative.
	const model = { ...chatModel, id: modelId, input: ["text", "image"] } as Model<Api>;
	console.log(`model ${modelId} · reasoning ${reasoning}${modelId !== chatModel.id ? " · $ at mini prices" : ""}`);
	if (out) mkdirSync(out, { recursive: true });

	let right = 0;
	let total = 0;
	let usd = 0;
	for (const c of cases) {
		const shot = await screenshot(c.window);
		if (out) writeFileSync(join(out, `${c.window.replace(/[^\w.-]+/g, "_")}.png`), Buffer.from(shot.png, "base64"));
		console.log(`\n"${shot.windowName}" ${shot.width}×${shot.height}, expected bold=${c.bold} italic=${c.italic}`);
		for (let r = 0; r < runs; r++) {
			const reply = await completeSimple(
				model,
				{
					messages: [
						{
							role: "user",
							content: [
								{ type: "text", text: question(text) },
								{ type: "image", data: shot.png, mimeType: "image/png" },
							],
							timestamp: Date.now(),
						},
					],
				},
				{ apiKey, maxTokens: 4_000, reasoning },
			);
			if (reply.stopReason === "error") throw new Error(reply.errorMessage ?? "model call failed");
			const raw = reply.content.map((p) => (p.type === "text" ? p.text : "")).join("");
			const json = raw.match(/\{[\s\S]*\}/)?.[0];
			let got: { found?: boolean; bold?: boolean; italic?: boolean } = {};
			try {
				got = json ? JSON.parse(json) : {};
			} catch {
				/* counted as wrong below */
			}
			const ok = got.found === true && got.bold === c.bold && got.italic === c.italic;
			total++;
			if (ok) right++;
			usd += reply.usage.cost.total;
			console.log(
				`  run ${r + 1}: ${ok ? "RIGHT" : "WRONG"}  found=${got.found} bold=${got.bold} italic=${got.italic}` +
					`  · ${reply.usage.input + reply.usage.cacheRead} in, ${reply.usage.output} out, $${reply.usage.cost.total.toFixed(5)}`,
			);
		}
	}
	console.log(`\n${right}/${total} right · $${usd.toFixed(4)} total`);
	process.exit(right === total ? 0 : 1);
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(2);
});
