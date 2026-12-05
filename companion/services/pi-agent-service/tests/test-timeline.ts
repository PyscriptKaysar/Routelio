/**
 * Timeline layer — Tier 1 of plans/05-memory-timeline.md.
 *
 * Covers the things that would be expensive or embarrassing to get wrong:
 * privacy (auth tokens, incognito, password fields), the size cap that stops a
 * 514 KB VS Code row, learned boilerplate stripping, and sessions-not-samples.
 *
 * Uses a scratch SQLite file, never the real _db.
 *
 * Run: npx tsx tests/test-timeline.ts
 */

import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	cleanUrl,
	isPrivateWindow,
	capText,
	contentHashOf,
	toTimelineRecord,
	MAX_TEXT_CHARS,
} from "../src/timeline/extract.js";
import { stripBoilerplate } from "../src/timeline/boilerplate.js";
import { initTimelineSchema } from "../src/timeline/schema.js";
import { readCheckpoint, writeCheckpoint } from "../src/timeline/worker.js";
import { pruneTimeline } from "../src/timeline/retention.js";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
	if (!ok) failures++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

// ── Privacy ──────────────────────────────────────────────────────
// Reason: this exact URL shape appeared in the founder's real capture, carrying
// a base64 auth blob in the query string.
const authUrl =
	"https://auth.netacad.com/auth/realms/skillsforall/login-actions/authenticate?client_id=b2e&client_data=eyJydSI6Imh0dHBz";
const cleaned = cleanUrl(authUrl) ?? "";
check("URL keeps host and path", cleaned.startsWith("auth.netacad.com/auth/realms"), cleaned);
check("URL drops the query string carrying the token", !cleaned.includes("eyJydSI6"));
check("URL drops '?' entirely", !cleaned.includes("?"));
check("URL fragment is dropped", (cleanUrl("https://x.com/a#tok=abc") ?? "") === "x.com/a");
check("bare host survives", (cleanUrl("example.com") ?? "") === "example.com");

check("incognito window is refused", isPrivateWindow("Untitled - Google Chrome (Incognito)"));
check("InPrivate window is refused", isPrivateWindow("Edge — InPrivate"));
check("normal window is allowed", !isPrivateWindow("Budgets - Google Chrome"));

const secretTree = JSON.stringify({
	attributes: { role: "Window", name: "Login" },
	children: [
		{ attributes: { role: "Document", name: "Login", text: "Sign in to continue" } },
		{ attributes: { role: "Edit", name: "Password", value: "hunter2-actual-secret" } },
	],
});
const secretRec = toTimelineRecord(secretTree, "Login", "chrome");
check(
	"password field value is never stored",
	!!secretRec && !secretRec.text.includes("hunter2"),
	secretRec ? secretRec.text.slice(0, 40) : "null",
);
check("the rest of the page still is", !!secretRec && secretRec.text.includes("Sign in"));
check(
	"private window returns no record at all",
	toTimelineRecord(secretTree, "Login (Incognito)", "chrome") === null,
);

// ── Size cap ─────────────────────────────────────────────────────
// Reason: measured — one VS Code capture produced a 514 KB timeline row.
const huge = "x".repeat(600_000);
const capped = capText(huge);
check("oversized text is capped", capped.length < MAX_TEXT_CHARS + 50, `${capped.length} chars`);
check("truncation is marked, not silent", capped.includes("[truncated]"));
check("short text is untouched", capText("hello") === "hello");

// ── Content identity ─────────────────────────────────────────────
check(
	"same content gives the same hash",
	contentHashOf("chrome", "W", "a.com", "t") === contentHashOf("chrome", "W", "a.com", "t"),
);
check(
	"different content gives a different hash",
	contentHashOf("chrome", "W", "a.com", "t") !== contentHashOf("chrome", "W", "a.com", "u"),
);
// Reason: fields are NUL-joined precisely so a space inside one can't fake the
// boundary of the next.
check(
	"field boundaries can't be forged",
	contentHashOf("a b", "c", null, "") !== contentHashOf("a", "b c", null, ""),
);

// ── Boilerplate learning ─────────────────────────────────────────
const tmp = path.join(os.tmpdir(), `routelio-timeline-test-${Date.now()}.db`);
const db = new Database(tmp);
try {
	initTimelineSchema(db);

	const nav = "Skip to main content\nDashboard\nMy units";
	// Reason: same nav under three DIFFERENT window titles is what marks it as
	// chrome. Under one title it's just that page's content.
	const pageA = stripBoilerplate(db, "chrome", "Week 8 Assignment", `${nav}\nAssignment due Friday`);
	const pageB = stripBoilerplate(db, "chrome", "Week 9 Lecture", `${nav}\nLecture on hashing`);
	const pageC = stripBoilerplate(db, "chrome", "Grades", `${nav}\nYour grade is 78`);

	check("first sighting keeps everything", pageA.includes("Dashboard"));
	check("page content is always kept (A)", pageA.includes("Assignment due Friday"));
	check("page content is always kept (B)", pageB.includes("Lecture on hashing"));
	check(
		"nav seen under 3 windows is stripped",
		!pageC.includes("Dashboard") && !pageC.includes("Skip to main content"),
		pageC.replace(/\n/g, " | "),
	);
	check("but that page's own content survives", pageC.includes("Your grade is 78"));

	// Reason: staring at one page must not make its headings look like nav.
	let repeated = "";
	for (let i = 0; i < 6; i++) {
		repeated = stripBoilerplate(db, "Code", "main.rs - project", "fn main\nlet x = 1");
	}
	check("repeat views of ONE window don't strip its content", repeated.includes("fn main"));

	// ── Sessions, not samples ──────────────────────────────────────
	const insert = db.prepare(
		`INSERT INTO timeline (started_at, ended_at, app, window, url, text, content_hash, source_uia_id)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
	);
	const h = contentHashOf("chrome", "Docs", "d.com", "body");
	insert.run("2026-09-20T10:00:00Z", "2026-09-20T10:00:00Z", "chrome", "Docs", "d.com", "body", h, 1);
	db.prepare("UPDATE timeline SET ended_at = ? WHERE content_hash = ?").run(
		"2026-09-20T10:05:00Z",
		h,
	);
	const rows = db.prepare("SELECT COUNT(*) AS n FROM timeline").get() as { n: number };
	const row = db.prepare("SELECT started_at, ended_at FROM timeline").get() as {
		started_at: string;
		ended_at: string;
	};
	check("unchanged screen stays one row", rows.n === 1);
	check(
		"and gains a duration instead of duplicating",
		row.started_at !== row.ended_at,
		`${row.started_at} → ${row.ended_at}`,
	);

	// ── FTS ────────────────────────────────────────────────────────
	const hit = db
		.prepare(
			"SELECT t.window FROM timeline_fts f JOIN timeline t ON t.id = f.rowid WHERE timeline_fts MATCH ?",
		)
		.get("body") as { window: string } | undefined;
	check("FTS index finds the row", hit?.window === "Docs");

	// ── Checkpoint on a fresh database ─────────────────────────────
	// Reason: the worker's progress lives in `meta`. That table used to be
	// created by the embedding schema (removed in plans/08); the timeline
	// schema must create it itself, or a new database breaks memory.
	let fresh = -1;
	let roundTrip = -1;
	let error = "";
	try {
		fresh = readCheckpoint(db);
		writeCheckpoint(db, 179);
		roundTrip = readCheckpoint(db);
	} catch (err) {
		error = err instanceof Error ? err.message : String(err);
	}
	check("fresh database: checkpoint starts at 0", !error && fresh === 0, error);
	check("checkpoint survives a write and read back", !error && roundTrip === 179, error || String(roundTrip));

	// ── Retention by age ───────────────────────────────────────────
	// Reason: stored stamps look like the engine's ("2026-12-05T01:14:51.841031200+00:00"),
	// SQLite's datetime() like "2026-12-05 01:14:51". Compared as TEXT, 'T' sorts
	// above ' ', so a row from the cutoff's own day looked newer than the cutoff
	// and survived a day too long. The case below sits on that day, before it.
	delete process.env.TIMELINE_MAX_DAYS;
	const engineStamp = (d: Date) => d.toISOString().replace("Z", "000000+00:00");
	const cutoff = new Date(Date.now() - 7 * 24 * 3_600_000);
	const cutoffDayStart = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth(), cutoff.getUTCDate()));
	// Halfway between midnight and the cutoff: same UTC date, older than the cutoff.
	const sameDayOlder = new Date((cutoffDayStart.getTime() + cutoff.getTime()) / 2);
	const ageRow = (label: string, when: Date) =>
		insert.run(engineStamp(when), engineStamp(when), "retention-test", label, null, "", `h-${label}`, 0);
	ageRow("same-day-older", sameDayOlder);
	ageRow("eight-days-old", new Date(Date.now() - 8 * 24 * 3_600_000));
	ageRow("fresh", new Date());
	pruneTimeline(db);
	const kept = (db.prepare("SELECT window FROM timeline WHERE app = 'retention-test'").all() as { window: string }[]).map(
		(r) => r.window,
	);
	check("retention: a row past the age limit on the cutoff's own day is deleted", !kept.includes("same-day-older"), kept.join(", "));
	check("retention: an older row is deleted", !kept.includes("eight-days-old"));
	check("retention: a fresh row is kept", kept.includes("fresh"));
} finally {
	db.close();
	fs.rmSync(tmp, { force: true });
	fs.rmSync(`${tmp}-wal`, { force: true });
	fs.rmSync(`${tmp}-shm`, { force: true });
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
