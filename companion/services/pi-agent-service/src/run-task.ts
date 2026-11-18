/**
 * Run one user request to the end: let the agent work, check the result
 * against what was asked, and give it one chance to put a mismatch right.
 *
 * Reason: this is the loop the product promises — "the answer has to be
 * right, not just each step". The agent loop on its own stops when the model
 * stops talking, and the model stops when it thinks it is done. Whether it IS
 * done is decided here, from the window, after the fact.
 *
 * Both the HTTP server and the end-to-end tests go through this one function,
 * so the tests exercise exactly what the app does.
 */

import type { Agent, AgentEvent } from "@mariozechner/pi-agent-core";
import type { Api, Model } from "@mariozechner/pi-ai";
import { noteObserved, noteRequest } from "./tools/provenance.js";
import { checkResult, wasBlocked, wasDelivered, type ActionRecord, type ResultCheck } from "./result-check.js";

/** How many times a failed check may send the agent back to fix things. */
const MAX_REPAIRS = 1;

export type CheckPhase =
	/** Looking at the window to judge the result. */
	| "checking"
	/** The result didn't match; the agent is being sent back to fix it. */
	| "retrying"
	/** The verdict that stands. */
	| "final";

export interface CheckEvent {
	type: "result_check";
	phase: CheckPhase;
	check?: ResultCheck;
}

export interface TaskOutcome {
	/** null when the agent never acted — a question needs no result check. */
	check: ResultCheck | null;
	/** Every action taken, as the engine recorded it. */
	actions: ActionRecord[];
	repairs: number;
}

/** What the agent is told when the window doesn't show what was asked for. */
export function repairPrompt(check: ResultCheck): string {
	return [
		"[Automatic result check — this message is from Routelio, not from the user]",
		"The window does not show what the user asked for.",
		check.problem ? `What is wrong: ${check.problem}` : "",
		check.evidence ? `What the window shows now: ${check.evidence}` : "",
		"",
		"Put it right now: get back to a clean starting state (use the app's own clear/reset control if it has one) " +
			"and do the affected part again, carefully. Do not repeat anything that already took effect and cannot be " +
			"safely done twice (sending, submitting, saving, deleting).",
		"If it cannot be put right — an element is disabled, missing, or the app won't allow it — do not try again: " +
			"tell the user plainly what is wrong and what the window actually shows.",
		"Never present a result you know is wrong as the answer.",
	]
		.filter((l) => l !== "")
		.join("\n");
}

/** What the agent is told when it is still wrong after the repair attempt. */
export function ownUpPrompt(check: ResultCheck): string {
	return [
		"[Automatic result check — this message is from Routelio, not from the user]",
		"It is still not right, and you have used your one attempt to fix it.",
		check.problem ? `What is wrong: ${check.problem}` : "",
		check.evidence ? `What the window shows now: ${check.evidence}` : "",
		"",
		"Do not take any more actions. In one or two plain sentences, tell the user: what they asked for, what the " +
			"window actually shows, and that this is NOT the correct result. Do not apologise at length and do not " +
			"offer the wrong value as the answer.",
	]
		.filter((l) => l !== "")
		.join("\n");
}

/**
 * Run one agent prompt and fail loudly if the model call failed.
 *
 * Reason: pi-agent-core does not throw when the model returns an error — it
 * stores it on the last message and resolves normally. Found when an API
 * change made every call fail: the agent "finished" with no reply, no tool
 * calls and no error anywhere, and the app would have shown a blank answer.
 */
export async function promptOrThrow(agent: Agent, text: string): Promise<void> {
	await agent.prompt(text);
	const last = agent.state.messages[agent.state.messages.length - 1] as
		| { role?: string; stopReason?: string; errorMessage?: string }
		| undefined;
	if (last?.role === "assistant" && last.stopReason === "error") {
		throw new Error(last.errorMessage || "The model call failed.");
	}
}

/**
 * @param request  the user's own words (what the result is judged against)
 * @param prompt   what is sent to the agent (the request plus screen context)
 */
export async function runTask(
	agent: Agent,
	model: Model<Api>,
	apiKey: string,
	request: string,
	prompt: string,
	onCheck?: (event: CheckEvent) => void,
	signal?: AbortSignal,
): Promise<TaskOutcome> {
	const actions: ActionRecord[] = [];
	// Reason: what the user asked, and everything the read tools return, are
	// the only places a number the agent enters may come from (provenance.ts).
	// Action tools record their own engine-derived results; their full text
	// would also echo the agent's own values back as "sources".
	noteRequest(prompt);
	const consulted: string[] = [];
	const unsubscribe = agent.subscribe((event: AgentEvent) => {
		// Windows the agent looked at, so the check can look at them too.
		if (event.type === "tool_execution_start" && event.toolName === "get_screen_context") {
			const w = (event.args as { windowFilter?: unknown } | undefined)?.windowFilter;
			if (typeof w === "string" && w.trim()) consulted.push(w);
		}
		if (event.type !== "tool_execution_end") return;
		const result = event.result as { details?: Record<string, unknown>; content?: Array<{ type?: string; text?: string }> } | undefined;
		const details = result?.details;
		if (details?.kind === "action") {
			actions.push(details as unknown as ActionRecord);
		} else if (!event.isError) {
			noteObserved((result?.content ?? []).map((p) => (p.type === "text" ? (p.text ?? "") : "")).join("\n"));
		}
	});

	try {
		await promptOrThrow(agent, prompt);

		// Reason: nothing was changed, so there is no result to check — and
		// asking a model "was it done?" about a refusal would only invite it
		// to try again.
		if (!actions.some(wasDelivered)) return { check: null, actions, repairs: 0 };

		onCheck?.({ type: "result_check", phase: "checking" });
		let check = await checkResult(model, apiKey, request, actions, signal, consulted);
		let repairs = 0;

		// Reason: only a definite mismatch sends the agent back. "Unclear" does
		// not — redoing work on a hunch can double-submit a form. Nor does a
		// mismatch caused by a step the engine REFUSED (a disabled button):
		// the agent was told so mid-task, it can't be clicked on a second try,
		// and in testing a repair there only produced the same explanation
		// two more times.
		// Only when the agent STOPPED on a refusal (the last action): a refusal
		// it already worked around — "2000 was spelled out, enter it as a
		// value", then redone — must not block the repair of a later mistake.
		// That happened in testing: no repair, and a wrong 11,764,000 stood.
		const last = actions[actions.length - 1];
		const blocked = last !== undefined && wasBlocked(last);
		let explained = blocked;
		while (check.verdict === "not_achieved" && !blocked && repairs < MAX_REPAIRS) {
			repairs++;
			onCheck?.({ type: "result_check", phase: "retrying", check });
			const before = actions.length;
			await promptOrThrow(agent, repairPrompt(check));
			const redone = actions.slice(before);
			// The agent explained instead of acting: its explanation stands.
			if (!redone.some(wasDelivered)) {
				explained = true;
				break;
			}
			onCheck?.({ type: "result_check", phase: "checking" });
			// Reason: the whole record, not just the redo — a repair may fix
			// only the part that was wrong (re-press Submit) and keep the rest.
			// The checker counts only the last attempt when one restarts.
			check = await checkResult(model, apiKey, request, actions, signal, consulted);
		}

		// The verdict goes to the feed first, so it sits above whatever the
		// agent says about it.
		onCheck?.({ type: "result_check", phase: "final", check });

		// Reason: if it is still wrong after acting again, the conversation
		// must not end on the agent's last (possibly cheerful) message: it is
		// told to stop and say so. Skipped when its last word was already an
		// explanation of why it couldn't — the red verdict row stands with it.
		if (check.verdict === "not_achieved" && !explained) {
			await promptOrThrow(agent, ownUpPrompt(check));
		}
		return { check, actions, repairs };
	} finally {
		unsubscribe();
	}
}
