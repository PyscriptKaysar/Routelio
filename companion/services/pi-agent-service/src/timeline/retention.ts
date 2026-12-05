/**
 * Timeline retention — bounded by disk first, age second.
 *
 * Reason: measured 22.6 MB/hour of extracted text at the old 2s cadence
 * (docs/design/memory-layer.md Part 4). Sessions-not-samples cuts that hard, but
 * "how much" depends entirely on how someone works — a day of one document is
 * nothing, a day of heavy browsing is not. An age limit alone bounds nothing,
 * so disk is the primary limit and age is the backstop.
 *
 * This is also the privacy dial: whatever is kept is what could leak.
 */

import type Database from "better-sqlite3";

const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024; // 1 GB
const DEFAULT_MAX_DAYS = 7;

function maxBytes(): number {
	const v = Number.parseInt(process.env.TIMELINE_MAX_BYTES ?? "", 10);
	return Number.isFinite(v) && v > 0 ? v : DEFAULT_MAX_BYTES;
}

function maxDays(): number {
	const v = Number.parseInt(process.env.TIMELINE_MAX_DAYS ?? "", 10);
	return Number.isFinite(v) && v > 0 ? v : DEFAULT_MAX_DAYS;
}

/** Approximate on-disk size of the timeline's text content. */
export function timelineSize(db: Database.Database): number {
	const row = db
		.prepare(
			`SELECT COALESCE(SUM(LENGTH(text) + LENGTH(COALESCE(window,'')) + LENGTH(COALESCE(url,'')) + 64), 0) AS n
			 FROM timeline`,
		)
		.get() as { n: number };
	return row.n;
}

/**
 * Drop the oldest rows until the timeline is inside both limits.
 * Deletes cascade to the FTS index via the triggers in schema.ts.
 */
export function pruneTimeline(db: Database.Database): {
	deletedByAge: number;
	deletedBySize: number;
} {
	// Reason: julianday() on both sides, never a text compare — stored stamps
	// have a 'T', datetime() a space, and 'T' sorts above ' ', so rows from the
	// cutoff's own day survived a day too long (tests/test-timeline.ts).
	const byAge = db
		.prepare(
			`DELETE FROM timeline WHERE julianday(ended_at) < julianday('now', ?)`,
		)
		.run(`-${maxDays()} days`).changes;

	let bySize = 0;
	const limit = maxBytes();

	// Reason: delete in batches and re-measure, rather than computing a running
	// total in SQL. Simpler, and the loop is bounded by the batch count.
	while (timelineSize(db) > limit) {
		const deleted = db
			.prepare(
				`DELETE FROM timeline WHERE id IN (
					SELECT id FROM timeline ORDER BY ended_at ASC LIMIT 200
				)`,
			)
			.run().changes;
		if (deleted === 0) break;
		bySize += deleted;
	}

	if (byAge > 0 || bySize > 0) {
		console.error(
			`[timeline] pruned ${byAge} rows past ${maxDays()}d, ${bySize} rows over ${(limit / 1048576).toFixed(0)}MB`,
		);
	}

	return { deletedByAge: byAge, deletedBySize: bySize };
}
