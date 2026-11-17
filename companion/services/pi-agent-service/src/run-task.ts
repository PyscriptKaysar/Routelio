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
import type { Model } from "@mariozechner/pi-ai";
import { checkResult, wasDelivered, type ActionRecord, type ResultCheck } from "./result-check.js";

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
 * @param request  the user's own words (what the result is judged against)
 * @param prompt   what is sent to the agent (the request plus screen context)
 */
export async function runTask(
	agent: Agent,
	model: Model<"openai-completions">,
	apiKey: string,
	request: string,
	prompt: string,
	onCheck?: (event: CheckEvent) => void,
	signal?: AbortSignal,
): Promise<TaskOutcome> {
	const actions: ActionRecord[] = [];
	const unsubscribe = agent.subscribe((event: AgentEvent) => {
		if (event.type !== "tool_execution_end") return;
		const details = (event.result as { details?: Record<string, unknown> } | undefined)?.details;
		if (details?.kind === "action") actions.push(details as unknown as ActionRecord);
	});

	try {
		await agent.prompt(prompt);

		// Reason: nothing was changed, so there is no result to check — and
		// asking a model "was it done?" about a refusal would only invite it
		// to try again.
		if (!actions.some(wasDelivered)) return { check: null, actions, repairs: 0 };

		onCheck?.({ type: "result_check", phase: "checking" });
		let check = await checkResult(model, apiKey, request, actions, signal);
		let repairs = 0;

		// Reason: only a definite mismatch sends the agent back. "Unclear" does
		// not — redoing work on a hunch can double-submit a form.
		while (check.verdict === "not_achieved" && repairs < MAX_REPAIRS) {
			repairs++;
			onCheck?.({ type: "result_check", phase: "retrying", check });
			const before = actions.length;
			await agent.prompt(repairPrompt(check));
			const redone = actions.slice(before);
			// The agent explained instead of acting: the mismatch stands.
			if (!redone.some(wasDelivered)) break;
			check = await checkResult(model, apiKey, request, redone, signal);
		}

		// Reason: if it is still wrong, the conversation must not end on the
		// agent's last (possibly cheerful) message. It is told to stop acting
		// and say so. The feed shows the failed check either way.
		if (check.verdict === "not_achieved") {
			await agent.prompt(ownUpPrompt(check));
		}

		onCheck?.({ type: "result_check", phase: "final", check });
		return { check, actions, repairs };
	} finally {
		unsubscribe();
	}
}
