/**
 * "Where did this value come from?" — refuse numbers the agent made up.
 *
 * Reason: in the founder's test the agent was asked for
 * 10 × 100 × 1000 × 99 + 250 − 150 / 2, worked 99,000,000 out in its head and
 * typed it — with one zero too many. The app never calculated anything. The
 * same failure in a business app is retyping an invoice number or an amount
 * from memory. So every multi-digit number the agent enters must be one that
 * exists somewhere real: in what the user asked, or in something a window
 * has shown during this conversation (including a result the app just
 * calculated). Anything else is refused before it is typed.
 *
 * Only numbers are checked. Free text the agent writes (a sentence in a
 * document) is the agent's job to compose; a number in it is still checked,
 * because a wrong number is the expensive mistake.
 *
 * Sources are recorded explicitly — the user's requests and text the ENGINE
 * returned — never the agent's own messages or arguments, which are where
 * invented numbers come from.
 */

const sources: string[] = [];
const MAX_SOURCES = 400;

/** Start a new conversation: forget everything recorded so far. */
export function clearSources(): void {
	sources.length = 0;
}

/** Something the user asked for. */
export function noteRequest(text: string): void {
	remember(text);
}

/** Something a window showed — a tree, a display, a step's effect. */
export function noteObserved(text: string): void {
	remember(text);
}

/** Everything recorded so far — for other "where did this come from?" checks (shortcut-guard.ts). */
export function sourceTexts(): readonly string[] {
	return sources;
}

function remember(text: string): void {
	if (!text) return;
	sources.push(normalise(text));
	if (sources.length > MAX_SOURCES) sources.splice(0, sources.length - MAX_SOURCES);
}

/**
 * Join digit groups so "99,000,000", "99 000 000" and "99000000" read alike.
 * Exported for tests.
 */
export function normalise(text: string): string {
	return text.replace(/(\d)[,\s   ](?=\d{3}(\D|$))/g, "$1");
}

/** Multi-digit numbers in a value, normalised. Single digits are not checked. */
export function numbersIn(value: string): string[] {
	const found = normalise(value).match(/\d+(?:\.\d+)?/g) ?? [];
	return found.filter((n) => n.replace(".", "").length >= 2);
}

function appearsIn(source: string, n: string): boolean {
	// Reason: as a whole number, not inside a longer one — "99" must not be
	// "found" inside "99000000".
	const escaped = n.replace(".", "\\.");
	return new RegExp(`(^|[^\\d.])${escaped}(?![\\d]|\\.\\d)`).test(source);
}

/** The numbers in `value` that appear in no recorded source. */
export function unsourced(value: string, extraSources: string[] = []): string[] {
	const pool = [...sources, ...extraSources.map(normalise)];
	return numbersIn(value).filter((n) => !pool.some((s) => appearsIn(s, n)));
}

const DIGIT_WORDS: Record<string, string> = {
	zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9",
	"decimal separator": ".", decimal: ".", point: ".",
};

/**
 * Numbers spelled out as a run of keypad clicks — ["Nine", "Nine", "Zero", …]
 * → "990…". The agent can still click digits one by one; the same rule
 * applies to the number they make.
 */
export function numbersFromKeyRuns(names: string[]): string[] {
	const out: string[] = [];
	let run = "";
	for (const raw of names) {
		const key = raw.trim().toLowerCase();
		const digit = DIGIT_WORDS[key] ?? (/^[0-9]$/.test(key) ? key : undefined);
		if (digit !== undefined) {
			run += digit;
		} else {
			if (run) out.push(run);
			run = "";
		}
	}
	if (run) out.push(run);
	return out;
}

/**
 * Spelled-out numbers too long to trust. Measured: given buttons named "One",
 * "Two"…, the agent spelled numbers key by key in 4 of 5 sequences despite
 * being told to enter values, and the founder's failure was a miscounted run
 * of zeros. Four keys is where the risk starts; shorter runs are allowed.
 */
export const MAX_SPELLED_DIGITS = 3;

export function overlongKeyRuns(names: string[]): string[] {
	return numbersFromKeyRuns(names).filter((n) => n.replace(".", "").length > MAX_SPELLED_DIGITS);
}

export function spelledOutMessage(numbers: string[]): string {
	const example = numbers[0];
	return (
		`Not done: ${numbers.map((n) => `"${n}"`).join(", ")} ${numbers.length === 1 ? "was" : "were"} spelled out one key at a time. ` +
		`Nothing was clicked. Enter numbers as values instead — e.g. { "enter": "${example}" } — so no key can be miscounted.`
	);
}

/** The refusal shown to the agent. */
export function unsourcedMessage(numbers: string[]): string {
	const list = numbers.map((n) => `"${n}"`).join(", ");
	return (
		`Not done: ${list} ${numbers.length === 1 ? "is" : "are"} not in the user's request or in anything a window has shown. ` +
		"Nothing was typed. Enter only numbers the user gave or the app displayed — if a value needs working out, " +
		"have the app work it out, read its result, then enter that."
	);
}
