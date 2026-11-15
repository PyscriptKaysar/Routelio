/**
 * Checks the trimmed event stream the Chat view reads.
 *
 * Run: npx tsx tests/test-ui-events.ts
 */

import type { AgentEvent } from "@mariozechner/pi-agent-core";
import { toUiEvent } from "../src/ui-events.js";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
	if (!ok) failures++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
	if (!ok && detail) console.log(`      ${detail}`);
}

const ev = (e: unknown) => toUiEvent(e as AgentEvent);

// ── Assistant text streams; other roles never reach the transcript ──
{
	const partial = ev({
		type: "message_update",
		message: { role: "assistant", content: [{ type: "text", text: "Opening " }, { type: "toolCall", id: "t1" }, { type: "text", text: "Calculator" }] },
	});
	check("assistant update → text so far", partial?.type === "assistant_text" && partial.text === "Opening Calculator" && partial.final === false, JSON.stringify(partial));

	const done = ev({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Done." }] } });
	check("assistant end → final text", done?.type === "assistant_text" && done.final === true);

	check("user messages are dropped", ev({ type: "message_end", message: { role: "user", content: "hi" } }) === null);
	check("tool-result messages are dropped", ev({ type: "message_end", message: { role: "toolResult", content: [{ type: "text", text: "x".repeat(40_000) }] } }) === null);
	check("message_start carries nothing to show", ev({ type: "message_start", message: { role: "assistant", content: [] } }) === null);
}

// ── Tool calls keep their verdict and lose their bulk ───────────
{
	const start = ev({ type: "tool_execution_start", toolCallId: "t1", toolName: "click_element", args: { ref: "e12" } });
	check("tool start keeps id, name and args", start?.type === "tool_start" && start.id === "t1" && start.tool === "click_element" && start.args.ref === "e12");

	const tree = "[Window] Big\n" + "  [Button] row\n".repeat(4_000);
	const end = ev({
		type: "tool_execution_end",
		toolCallId: "t1",
		toolName: "get_screen_context",
		isError: false,
		result: { content: [{ type: "text", text: tree }], details: { windowName: "Big", source: "live" } },
	});
	check("tool end keeps details", end?.type === "tool_end" && end.details?.windowName === "Big");
	check("tool end drops the tree — preview is capped", end?.type === "tool_end" && end.preview.length <= 600, String(end?.type === "tool_end" && end.preview.length));
	check("the whole frame stays small", JSON.stringify(end).length < 1_000, String(JSON.stringify(end).length));

	const action = ev({
		type: "tool_execution_end",
		toolCallId: "t2",
		toolName: "click_element",
		isError: false,
		result: { content: [{ type: "text", text: "click e21 → REFUSED — nothing was done" }], details: { kind: "action", status: "refused", label: 'Click "Approve"' } },
	});
	check("an action's verdict reaches the UI", action?.type === "tool_end" && action.details?.status === "refused");

	const bare = ev({ type: "tool_execution_end", toolCallId: "t3", toolName: "x", isError: true, result: undefined });
	check("a missing result doesn't throw", bare?.type === "tool_end" && bare.details === null && bare.preview === "");
}

// ── Lifecycle markers pass through without their payloads ───────
{
	const end = ev({ type: "agent_end", messages: [{ role: "user", content: "x".repeat(50_000) }] });
	check("agent_end drops the conversation dump", JSON.stringify(end) === '{"type":"agent_end"}', JSON.stringify(end).slice(0, 80));
	check("tool_execution_update is dropped", ev({ type: "tool_execution_update", toolCallId: "t", toolName: "x", args: {}, partialResult: {} }) === null);
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
