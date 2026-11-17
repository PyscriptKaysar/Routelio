/**
 * A tiny model of Windows Calculator in Standard mode, used to build realistic
 * engine records ("Two → Display is 12") for evaluating the result checker
 * without driving the real app.
 *
 * It mimics what the engine actually reports per step (measured in traces):
 * - a digit changes the display:              "Display is 128"
 * - the first operator adds the expression:   "Expression is 128 × "
 * - a later operator updates the running total first: "Display is 5,888"
 * - Equals shows the result:                  "Display is 5,987"
 * - a key that changes nothing has no effect and status no_change
 * Standard mode applies each operation as it is keyed — no precedence.
 */

import type { ActionRecord } from "../../src/result-check.js";
import type { StepDetail } from "../../src/tools/action-format.js";

const DIGITS: Record<string, string> = {
	Zero: "0", One: "1", Two: "2", Three: "3", Four: "4", Five: "5", Six: "6", Seven: "7", Eight: "8", Nine: "9",
};
// How Calculator names each operator in its expression line.
const OPS: Record<string, { sym: string; fn: (a: number, b: number) => number }> = {
	Plus: { sym: "+", fn: (a, b) => a + b },
	Minus: { sym: "Minus (", fn: (a, b) => a - b },
	"Multiply by": { sym: "×", fn: (a, b) => a * b },
	"Divide by": { sym: "÷", fn: (a, b) => a / b },
};

function show(n: number): string {
	return n.toLocaleString("en-US", { maximumFractionDigits: 10 });
}

export interface CalcState {
	acc: number | null;
	op: string | null;
	entry: string;
	display: string;
	expression: string;
}

export function freshCalc(): CalcState {
	return { acc: null, op: null, entry: "", display: "0", expression: "" };
}

/** Press keys on `state`, returning the per-step record the engine would produce. */
export function press(state: CalcState, keys: string[]): StepDetail[] {
	const steps: StepDetail[] = [];
	for (const key of keys) {
		const before = `${state.display}|${state.expression}`;
		let effect: string | null = null;

		if (key === "Clear") {
			Object.assign(state, freshCalc());
			effect = "Display is 0";
		} else if (key in DIGITS) {
			state.entry = state.entry === "0" ? DIGITS[key] : state.entry + DIGITS[key];
			state.display = show(Number(state.entry));
			effect = `Display is ${state.display}`;
		} else if (key in OPS) {
			const value = state.entry !== "" ? Number(state.entry) : Number(state.display.replace(/,/g, ""));
			if (state.acc !== null && state.op && state.entry !== "") {
				state.acc = OPS[state.op].fn(state.acc, value);
				state.display = show(state.acc);
				effect = `Display is ${state.display}`;
			} else {
				state.acc = value;
				effect = null;
			}
			state.op = key;
			state.entry = "";
			state.expression = `${state.acc} ${OPS[key].sym} `;
			effect ??= `Expression is ${state.expression}`;
		} else if (key === "Equals") {
			if (state.acc !== null && state.op) {
				const b = state.entry !== "" ? Number(state.entry) : state.acc;
				state.expression = `${state.acc} ${OPS[state.op].sym} ${b}=`;
				state.acc = OPS[state.op].fn(state.acc, b);
				state.display = show(state.acc);
				state.op = null;
				state.entry = "";
				state.acc = null;
			}
			effect = `Display is ${state.display}`;
		} else {
			throw new Error(`calc-sim: unknown key ${key}`);
		}

		const changed = `${state.display}|${state.expression}` !== before;
		steps.push({ name: key, status: changed ? "ok" : "no_change", effect: changed ? effect : null });
	}
	return steps;
}

/** One click_element sequence on Calculator, as the engine would record it. */
export function calcAction(state: CalcState, keys: string[]): ActionRecord {
	const steps = press(state, keys);
	const delivered = steps.some((s) => s.status === "ok");
	return {
		label: `Click ${keys.join(" · ")}`,
		status: delivered ? "ok" : "no_change",
		summary: delivered ? `All ${keys.length} steps were delivered, in order.` : "Nothing changed.",
		window: "Calculator",
		changes: [`~ [Text] Display is ${state.display} #e14`],
		steps,
	};
}

/** The Calculator window as the checker reads it. */
export function calcWindow(state: CalcState): string {
	return [
		'Window "Calculator":',
		"[Window] Calculator #e1",
		"  [Text] Calculator #e8",
		...(state.expression ? [`  [Text] Expression is ${state.expression} #e70`] : []),
		`  [Text] Display is ${state.display} #e14`,
		"  [Group] Standard operators #e32",
		"    [Button] Divide by #e33",
		"    [Button] Multiply by #e34",
		"    [Button] Minus #e35",
		"    [Button] Plus #e36",
		"    [Button] Equals #e37",
		"  [Group] Number pad #e38",
		"    [Button] Zero #e39 … [Button] Nine #e48",
	].join("\n");
}

/** "128" → ["One", "Two", "Eight"]. */
export function digitsOf(n: number | string): string[] {
	const names = Object.fromEntries(Object.entries(DIGITS).map(([k, v]) => [v, k]));
	return String(n).split("").map((d) => names[d]);
}
