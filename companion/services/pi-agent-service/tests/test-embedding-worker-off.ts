/**
 * Tier 0 of plans/05-memory-timeline.md.
 *
 * Guards two things that cost us weeks:
 *   1. Raw-tree embedding stays OFF. Measured 20 Sept 2026 at ~13.2M tokens/hour
 *      against a 500K/day cap — the budget lasts 2.4 minutes and it stalled the
 *      worker at tree 3 of 370.
 *   2. The worker can always say what it is doing. It failed silently for weeks;
 *      nobody could tell without opening the SQLite file by hand.
 *
 * Run: npx tsx tests/test-embedding-worker-off.ts
 */

import {
	startEmbeddingWorker,
	stopEmbeddingWorker,
	getEmbeddingWorkerStatus,
} from "../src/embedding-worker.js";

let failures = 0;

function check(name: string, ok: boolean, detail = "") {
	if (!ok) failures++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

// Reason: must not start the raw loop, and must say why — loudly — rather than
// returning quietly the way it used to.
startEmbeddingWorker();

const s = getEmbeddingWorkerStatus();

check("raw-tree embedding is off by default", s.rawTreeEmbeddingEnabled === false);
check("worker did not start", s.running === false);
check(
	"status reports where it stopped",
	typeof s.lastProcessedUiaId === "number",
	`last_embedded_uia_id=${s.lastProcessedUiaId}`,
);
check(
	"status reports the backlog rather than hiding it",
	typeof s.pendingTrees === "number" && s.pendingTrees >= 0,
	`${s.pendingTrees} trees unprocessed`,
);
check(
	"status reports budget use",
	typeof s.tokensUsedToday === "number" && s.dailyTokenCap > 0,
	`${s.tokensUsedToday}/${s.dailyTokenCap}`,
);
// Reason: a bare "disabled" is what made this invisible before — the note has to
// say enough that someone reading it knows this is deliberate, not broken.
check("status explains itself", s.note.includes("OFF by design"));

// Reason: EMBED_RAW_TREES=1 must still work, because Tier 2 reuses this
// pipeline with summaries as its source. Off by default, not deleted.
check(
	"the override still exists as an escape hatch",
	process.env.EMBED_RAW_TREES !== "1" || s.rawTreeEmbeddingEnabled === true,
);

stopEmbeddingWorker();

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
