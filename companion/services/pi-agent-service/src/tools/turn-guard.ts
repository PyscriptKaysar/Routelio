/**
 * Stops a batch of actions once one of them hasn't been done.
 *
 * Reason: the model often answers with several tool calls at once. They run
 * one after another, but it wrote them all before seeing a single result —
 * so when the first click of a batch was refused, the other ten were still
 * fired at the window, each on the assumption that the first had worked.
 * Traced: 11 calls refused in the same second, and separately 22 clicks sent
 * blind in one turn.
 *
 * Within one assistant turn, after an action is refused or fails, every later
 * action in that same batch is refused too, without touching the desktop. The
 * model then gets to look at what happened and decide again.
 */

import type { ActStatus } from "./engine-client.js";

let stoppedBy: string | null = null;

/** Call at the start of every assistant turn. */
export function resetTurnGuard(): void {
	stoppedBy = null;
}

/** Record how an action ended. */
export function noteAction(status: ActStatus, label: string): void {
	if (status === "refused" || status === "failed") stoppedBy ??= label;
}

/** If an earlier action in this batch wasn't done, the reason not to proceed. */
export function batchStopped(): string | null {
	return stoppedBy
		? `Skipped — an earlier action in this same batch was not done (${stoppedBy}), and this one was written before you saw that. ` +
				`Nothing was done. Read that result, then decide what to do next.`
		: null;
}
