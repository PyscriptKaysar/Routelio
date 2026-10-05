/**
 * Checks formatLocalTime — the fix for the model reporting UTC as the current
 * time ("it's 11:19 AM" when the user's clock said 7:19 PM).
 *
 * Run: npx tsx tests/test-local-time.ts
 */

import { formatLocalTime } from "../src/tools/screen.js";

let failures = 0;

function check(name: string, actual: string, expected: string) {
	const ok = actual === expected;
	if (!ok) failures++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
	if (!ok) console.log(`      expected ${expected}\n      actual   ${actual}`);
}

// The two timestamp shapes that actually reach this function:
//   uia_trees.timestamp  — "2026-09-19T11:28:11.780697200+00:00" (sqlx/chrono)
//   http.rs capturedAt   — "2026-09-19T11:28:11+00:00"           (to_rfc3339)
const utcSamples = [
	"2026-09-19T11:28:11.780697200+00:00",
	"2026-09-19T11:28:11+00:00",
	"2026-09-19T11:28:11Z",
];

for (const iso of utcSamples) {
	// Reason: assert against the same instant formatted locally rather than a
	// hardcoded string — the test must pass in any timezone, not just UTC+8.
	const expected = new Date(iso).toLocaleString("sv-SE", { hour12: false });
	check(`localises ${iso}`, formatLocalTime(iso), expected);
}

// Reason: the whole point of the fix — a machine east of UTC must NOT see the
// UTC hour. Skipped on a UTC machine, where there is nothing to shift.
const offsetMinutes = -new Date().getTimezoneOffset();
if (offsetMinutes !== 0) {
	const out = formatLocalTime("2026-09-19T11:28:11+00:00");
	check("does not echo the UTC hour", String(out.includes("11:28:11")), "false");
} else {
	console.log("SKIP  offset check (machine is on UTC)");
}

// Reason: an unparseable value must survive as-is, not become "Invalid Date".
check("passes through garbage", formatLocalTime("not-a-date"), "not-a-date");

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
