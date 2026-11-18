/**
 * Checks the "where did this value come from?" guard.
 *
 * Run: npx tsx tests/test-provenance.ts
 */

import {
	overlongKeyRuns,
	clearSources,
	noteObserved,
	noteRequest,
	numbersFromKeyRuns,
	numbersIn,
	normalise,
	unsourced,
} from "../src/tools/provenance.js";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
	if (!ok) failures++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
	if (!ok && detail) console.log(`      ${detail}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ── Reading numbers ─────────────────────────────────────────────
check("digit groups are joined", normalise("Display is 99,000,000") === "Display is 99000000");
check("spaced groups are joined", normalise("1 000 000") === "1000000");
check("a list is not joined into one number", normalise("10, 100, 1000") === "10, 100, 1000", normalise("10, 100, 1000"));
check("multi-digit numbers only", same(numbersIn("Invoice 7, total 1,250.50 for 12 items"), ["1250.50", "12"]), JSON.stringify(numbersIn("Invoice 7, total 1,250.50 for 12 items")));
check("key runs become numbers", same(numbersFromKeyRuns(["Clear", "Nine", "Nine", "Zero", "Multiply by", "Four", "Six", "Equals"]), ["990", "46"]));
check("digit-labelled keys count too", same(numbersFromKeyRuns(["1", "2", "Decimal separator", "5"]), ["12.5"]));

// ── The founder's case ──────────────────────────────────────────
clearSources();
noteRequest("nice now i have some couple of calculations to do, 10 x 100 x 1000 x 99 + 250 - 150 / 2");
check("numbers from the request are fine", same(unsourced("10"), []) && same(unsourced("1000"), []) && same(unsourced("250"), []));
check("a product worked out in the head is refused", same(unsourced("99000000"), ["99000000"]));
check("…and so is the miscounted one", same(unsourced("990000000"), ["990000000"]));
check("75 (150 / 2 done mentally) is refused", same(unsourced("75"), ["75"]));
noteObserved("Equals → Display is 75");
check("…until the app has shown it", same(unsourced("75"), []));
noteObserved("Display is 99,000,000");
check("a displayed result with grouping can be entered", same(unsourced("99000000"), []));

// ── Whole numbers only ──────────────────────────────────────────
clearSources();
noteRequest("work out 128 × 46");
check("'12' is not found inside '128'", same(unsourced("12"), ["12"]));
check("'28' is not found inside '128'", same(unsourced("28"), ["28"]));
check("single digits are never checked", same(unsourced("7"), []));
noteRequest("now try 12.5 × 4");
check("a decimal from the request is fine", same(unsourced("12.5"), []));
check("its integer part alone is not", same(unsourced("12"), ["12"]));

// ── Data entry ──────────────────────────────────────────────────
clearSources();
noteRequest("copy the invoice from the source window into the form");
noteObserved("[Text] Invoice no: INV-20431  [Text] Amount: 1,875.40");
check("an id read from a window is fine", same(unsourced("INV-20431"), []));
check("an amount read from a window is fine", same(unsourced("1875.40"), []));
check("a mistyped id is refused", same(unsourced("INV-20413"), ["20413"]));
check("an invented total is refused", same(unsourced("Total 3,750.80"), ["3750.80"]));

clearSources();
check("after clearing, nothing is sourced", same(unsourced("1000"), ["1000"]));

// ── Long numbers spelled out key by key ─────────────────────────
check("a 3-digit run is allowed", same(overlongKeyRuns(["One", "Two", "Eight", "Multiply by"]), []));
check("a 4-digit run is refused", same(overlongKeyRuns(["One", "Zero", "Zero", "Zero"]), ["1000"]));
check("the founder's 99,000,000 is refused", same(overlongKeyRuns(["Nine", "Nine", "Zero", "Zero", "Zero", "Zero", "Zero", "Zero"]), ["99000000"]));
check("a decimal point doesn't count as a digit", same(overlongKeyRuns(["One", "Two", "Decimal separator", "Five"]), []));

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
