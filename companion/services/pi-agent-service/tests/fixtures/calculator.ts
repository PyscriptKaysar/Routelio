/**
 * Helpers for tests that drive the real Windows Calculator.
 *
 * As everywhere in these tests, the Calculator's own accessibility tree is
 * the judge — never the agent's sentence and never a tool's return value.
 */

import { execSync } from "node:child_process";
import { doSequence, snapshot } from "../../src/tools/engine-client.js";
import type { RawUiaNode } from "../../src/tools/screen-utils.js";
import { sleep } from "./harness.js";

/** Close every Calculator window, so the next run starts from a cold launch. */
export function closeCalculator(): void {
	try {
		execSync("taskkill /F /IM CalculatorApp.exe", { stdio: "ignore" });
	} catch {
		// Not running — nothing to close.
	}
}

function names(tree: RawUiaNode, out: string[] = []): string[] {
	const name = (tree.attributes as { name?: string } | undefined)?.name;
	if (name) out.push(name);
	for (const c of tree.children ?? []) names(c, out);
	return out;
}

export interface CalculatorState {
	/** The number on the display, e.g. 5888. NaN if it can't be read. */
	display: number;
	/** The raw display text, e.g. "5,888". */
	displayText: string;
	/** The expression line, e.g. "128 × 46=". Empty when there is none. */
	expression: string;
}

/** Read what Calculator shows right now, or null if it isn't open. */
export async function readCalculator(): Promise<CalculatorState | null> {
	const out = await snapshot("Calculator");
	if (!out.ok) return null;
	const all = names(out.snapshot.tree);
	const displayText = all.find((n) => n.startsWith("Display is "))?.slice("Display is ".length) ?? "";
	const expression = all.find((n) => n.startsWith("Expression is "))?.slice("Expression is ".length) ?? "";
	// Reason: Calculator groups digits ("5,888") and may use a non-breaking
	// space or a different minus sign depending on locale.
	const cleaned = displayText.replace(/[,\s  ]/g, "").replace("−", "-");
	return { display: cleaned ? Number(cleaned) : Number.NaN, displayText, expression: expression.trim() };
}

/** Wait until Calculator has no window (after closing it). */
export async function waitCalculatorGone(): Promise<void> {
	for (let i = 0; i < 20; i++) {
		if (!(await readCalculator())) return;
		await sleep(250);
	}
}

/** Put Calculator in Standard mode if it is in another one (it remembers its mode). */
export async function ensureStandardMode(): Promise<void> {
	await ensureMode("Standard");
}

export async function ensureMode(mode: "Standard" | "Scientific"): Promise<void> {
	const out = await snapshot("Calculator");
	if (!out.ok || names(out.snapshot.tree).includes(`${mode} Calculator mode`)) return;
	await doSequence("Calculator", [{ target: "Open Navigation" }]);
	await doSequence("Calculator", [{ target: `${mode} Calculator` }]);
	await sleep(500);
}
