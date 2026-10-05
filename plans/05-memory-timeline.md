# Plan 05 — Memory Timeline

> **Goal:** make *"what was I doing 30 minutes ago"* work. It failed live on
> 20 Sept after 40 minutes of real work, because the embedding worker stalled at
> tree 3 of 370 and nothing since has reached memory.

**Status:** ✅ **DONE** — all three checkpoints passed (22 Sept 2026) · **Depends on:** [`docs/design/memory-layer.md`](../docs/design/memory-layer.md) (Tier 0 + Tier 1 of its build order) · **Unlocks:** summaries, Rewind, anything that needs to know what happened

---

## The safety rule: perception must not regress

**The existing 2s foreground capture loop and the `uia_trees` table are not
touched by this plan.** The timeline is a *new* table with its own capture
logic, running alongside.

**Why:** `get_screen_context` reads the latest stored `uia_trees` row when not
doing a live read. Changing that capture's cadence would make stored reads
staler and could regress tests that pass today — the PowerShell clock, "what
file am I on", "what's in Claude". Those are hard-won and verified. We keep
paying the 2s CPU cost for now and optimise it in a later plan, once the
timeline has proved itself. One gamble at a time.

**The only existing behaviour that changes** is `search_memory`, which today
searches an index holding one VS Code sidebar and two captures of our own
window. It can only improve.

## Why this shape

The brief's Part 4 proves embedding raw captures is **~1000× over budget** — the
daily allowance lasts 2.4 minutes. So this plan does the cheap thing that
answers the common question: **a time-and-keyword timeline, no AI in the read
path.** Summaries and embeddings come later, on compressed data (Tier 2, its own
plan).

**Screenpipe's whole product is screen memory and they don't embed screen
content at all** — only speaker IDs in audio. We're not inventing a shortcut,
we're stopping doing something nobody else does.

## Decisions taken (these were the brief's open questions)

| Question | Call | Why |
|---|---|---|
| **OCR or accessibility tree?** | **Tree.** No OCR in this plan | It's already captured at zero extra cost. The real problem isn't the source, it's that we keep too much of it — see extraction below. Revisit OCR when the content is genuinely pixels (PDFs, video), which belongs to the vision layer, not here |
| **Who writes summaries?** | **Not in this plan.** When it happens: the cloud model we already have | Zero new dependency. Summary volume is tiny, so cost is noise. Only move local if measurement says otherwise |
| **How long to keep raw?** | **Disk budget, not just days.** Default 1 GB / 7 days, whichever comes first | Measured below — days alone don't bound anything when usage varies |
| **Project zones (Study vs Work)?** | **No.** One timeline | We store app + window, so zones are a filter we can add later without a migration. Building it before the timeline works is speculative |

## What I measured first (20 Sept)

Ran the real extractor over all 370 captured trees:

```
app        trees   raw MB   text MB   kept
chrome       341    23.73      5.80   24.4%
Code           7    18.39      9.43   51.3%
explorer      10     0.15      0.00    0.3%
TOTAL        370    42.39     15.25   36.0%

extracted text: 22.6 MB/hour  |  8h day = 181 MB  |  7 days = 1.24 GB
```

**Two things this exposed:**

**1. Extraction keeps junk.** A real sample:

```
[chrome] FIT3161 ... MonashELMS1 - Google Chrome
URL: learning.monash.edu/mod/assign/view.php?id=5727834
Page: FIT3161 ... MonashELMS1
Skip to main content
Home
Dashboard
My units
Show notification window with no new notifications
```

Six of those nine lines are navigation chrome that appears on every page of
that site. We'd store it thousands of times. Stripping boilerplate matters more
than choosing between tree and OCR.

**2. We would store secrets.** Another sample was a login URL carrying a
base64 auth token. That's the brief's Part 2 rule 3 arriving in real data on day
one, not as a hypothetical.

---

## Steps and checkpoints

### Tier 0 — stop the waste *(subtractive, hours)*

1. ~~**Stop embedding raw trees.**~~ ✅ `EMBED_RAW_TREES` flag, default off.
   The pipeline is kept intact (Tier 2 reuses it with summaries as the source),
   and the flag is an escape hatch for experiments.
2. ~~**Make the worker's state visible.**~~ ✅ Loud multi-line startup message
   explaining *why* it isn't running, a `cappedOut` stall log that fires once
   rather than being swallowed, and `GET /memory/status` on port 3040 exposing
   `lastProcessedUiaId`, `pendingTrees`, `tokensUsedToday`, `dailyTokenCap`,
   `cappedOut`, `lastError`. Covered by `tests/test-embedding-worker-off.ts`.
   - 🟡 **Checkpoint 1 — is anything still burning money?** Run for 10 minutes.
     Token spend should be **zero**, and the worker's state should be readable
     without opening the database.

### Tier 1 — the timeline *(the actual feature)*

3. ~~**Timeline capture, on change.**~~ ✅ `timeline/worker.ts` polls `uia_trees`
   every 5s and never walks a window itself. Implemented as **sessions, not
   samples**: identical content extends the current row's `ended_at` instead of
   inserting, so rows carry a duration and repeats cost nothing.
4. ~~**Extract properly.**~~ ✅ `timeline/extract.ts` + `boilerplate.ts`.
   Boilerplate detection is **learned, not hardcoded** — a line appearing under
   3+ distinct window titles of the same app is chrome. URLs keep host+path
   only; query strings and fragments are dropped. Password-ish fields and
   incognito windows are never recorded. **Text capped at 4 KB/row** after a
   measured 514 KB VS Code row.
5. ~~**The timeline table.**~~ ✅ `timeline` + external-content `timeline_fts`
   (FTS5/BM25, porter) + `timeline_line_stats`, with triggers keeping the index
   in sync. No embeddings anywhere.
6. ~~**Retention.**~~ ✅ `timeline/retention.ts` — 1 GB / 7 days, whichever first, tunable via `TIMELINE_MAX_BYTES` / `TIMELINE_MAX_DAYS`. Runs every 60 cycles. `uia_trees` untouched.
7. ~~**`what_happened`**~~ ✅ New tool: `minutesAgo`, optional `app`, optional
   `detail`. Returns sessions in order with local-time spans and durations.
   Overlap-based, so something started before the window still counts. Says
   plainly when nothing was recorded rather than inventing a timeline.
8. ~~**Repoint `search_memory`**~~ ✅ Now FTS5/BM25 over the timeline. Query
   terms are quoted so `-`, `"` and `*` can't turn a search into a syntax error.
   Snippets show the line containing the match, not the top of the page.
   - 🟡 **Checkpoint 2 — the test that failed.** Work normally for 30 minutes,
     then ask *"what was I doing past 30 mins"*. It should name the actual apps,
     pages and documents, in roughly the right order. Also ask *"what sites did
     I look at"* and one keyword question about something you read.
   - 🟡 **Checkpoint 3 — is it affordable?** After that session: how much disk
     did it use, how many rows, and how much did the 2s→on-change switch
     actually save? If it's still over ~5 MB/hour, extraction needs another pass
     before we build on it.

**My own testing at each step:** `npx tsc --noEmit`, a unit test for extraction
and boilerplate-stripping, and I run each flow before showing you.

---

## Done when

- [x] *"What was I doing past 30 mins"* answers correctly after a real work session
- [x] *"What sites did I look at today"* works
- [x] A keyword question finds something you actually read — verbatim course definitions and an exact YouTube comment with its username
- [x] **Zero** embedding tokens spent — the read path costs nothing
- [x] Disk growth measured: **513 KB/hour** (was 22.6 MB/hour before this plan) = 4 MB per 8h day, 28 MB/week. The 1 GB budget would take ~36 weeks of full days to fill
- [x] No auth tokens, password fields or incognito windows in the timeline
- [x] The worker can't fail silently again
- [x] **Perception is unchanged** — the 2s loop and `uia_trees` were never touched
- [x] No UI work

## Not in this plan

Summaries · embedding anything · OCR · project zones · the Rewind UI · audio ·
a memory inspector. Tier 2 and Tier 3 in the brief, each its own plan.

## What could go wrong

| Risk | Handling |
|---|---|
| **On-change capture misses slow changes** — a page that loads progressively, a terminal printing output | Keep a floor: write a timeline row at least every N seconds even without a detected change. Tune at checkpoint 3. Note this only affects the timeline; perception is unaffected |
| **Boilerplate stripping removes real content** — a heading that looks like nav | Test against real captured pages before trusting it. Err toward keeping |
| **FTS5 finds the words but not the meaning** — "that error I saw" | Expected. That's what Tier 2 summaries + embeddings are for. Don't fix it here |
| **Timeline is accurate but unreadable** — 400 rows of fragments the model can't summarise | Checkpoint 2 catches it. Likely fix is grouping by app/session at read time, not more storage |

## Open questions

1. **What counts as "a change" for a terminal or chat** that updates constantly
   but where each update matters? May need a per-app rule.
2. **Should the timeline record actions the agent took**, not just what the user
   saw? Would make Shadow Mode much easier later. Cheap to add now, awkward to
   retrofit.

---

## Checkpoint 2 log — 20 Sept 2026

**The timeline itself worked first time.** "What was I doing past 30 mins" came
back with the real apps, pages and durations — the question that returned
nothing before this plan. What failed was everything downstream of it.

**Two rounds of failure, both mine, both in the tool layer — not the data.**

*Round 1: the model was never shown the content.* `what_happened` defaulted to
`detail: false`, and my tool description told the model titles were "usually
enough". So it got titles, believed the description, and reported that the
timeline had no page content — while 23 rows containing the answer sat in the
table. Fixed: detail defaults on, and the description now states outright that
page text IS recorded, ending with *"never tell the user their activity wasn't
recorded without searching first."*

*Round 2: the snippet showed the wrong part of the page.* Still "couldn't tell
which module". The snippet was the first 6 lines — which on that page are
`Skip to Course Outline / Cisco Networking Academy Home / Content / Gradebook`.
Pure navigation. `Module 6: Digital Forensics...` sits at **line 20**. From the
model's side, "only the page title was captured" was literally true.

**An idea I tested and threw away:** show only the lines that *changed* across a
group of captures, on the theory that nav is constant and content varies. Ran it
against the real rows: of 87 lines, 84 were identical and the only two that
changed were a progress percentage. The module name was in the *constant* part.
Exactly backwards — worth recording so nobody tries it again.

**What actually fixed it: merge, then enlarge.** Consecutive captures of the
same window collapse into one entry (measured: **78 rows → 19 entries**), which
buys each entry a ~1000-char snippet instead of ~300 at the same total cost
(20.3 KB for two hours, bounded at 24 KB with graceful degradation to titles).

The Cisco entry now reads:

```
8:47 PM–9:13 PM (26m)  [chrome] Cisco Networking Academy: Cyber Threat Management
    netacad.com/launch
    ... Module 6: Digital Forensics and Incident Analysis and Response · 65% ·
    6.4. Incident Response · 9 / 12 · 6.4.4 NIST Incident Response Life Cycle …
```

**The lesson for this layer:** storing the right data was the easy half. Handing
it to the model in a form it can use is where both failures were, and neither
was visible from the database — only from reading what the tool actually
returned.

**Still open:** 63% of rows are Routelio recording itself (its live "Last Sync"
clock defeats session dedup, so every 5s is a new row). Merging hides most of
the cost at display time; the founder has deferred the real fix.

### Checkpoint 2 — passed (21 Sept 2026)

After the merge-and-enlarge fix, on a real session:

- *"what was I doing yesterday"* → correct: the YouTube videos, the Cisco course,
  VS Code, Routelio. With **Module 6** named.
- *"list the key topics in that module"* → correct, from memory alone: Evidence
  Handling and Attack Attribution · The Cyber Kill Chain · The Diamond Model of
  Intrusion Analysis · Incident Response · Establishing an IR Capability · IR
  Stakeholders · NIST Incident Response Life Cycle.
- *"the YouTuber's name and an exact comment"* → named the channel (Evample),
  and **correctly refused** the comment.

**That refusal is a pass, not a failure.** Checked the data: the string
"Comments" appears (the section heading) but no comment text — YouTube
lazy-loads comments below the fold, so they were never in the accessibility
tree. The model distinguished "I have this" from "I don't", which is the
**Honest** test in `docs/design/memory-layer.md` §6. Two rounds earlier it did
the opposite: claimed no memory while holding the answer.

**Known limitation this exposes:** we only record what was rendered. Anything
behind a scroll — comments, long threads, collapsed sections — isn't captured.
Fixing that means scroll-aware capture, which is not in this plan.

### Checkpoint 3 — passed (22 Sept 2026)

**513 KB/hour** measured on a real session — against 22.6 MB/hour before this
plan, and a target of "under ~5 MB/hour". Sessions-not-samples plus the 4 KB row
cap did the work. A full 8-hour day is 4 MB; the 1 GB budget would take about
36 weeks of full days to fill, so retention is effectively bounded by the 7-day
limit rather than by disk.

Routelio recording itself is now 35 of 60 rows but only **38% of the bytes** —
its rows are small. Still the largest single source of rows; still unfixed.

### The final bug, and the pattern behind all of them

`search_memory` returned 240 characters chosen by matching the query's *first
word* against the *first matching line*. On a real page that lands on a nav item
or a table-of-contents entry. The YouTube comments sat at **line 32 of 147** and
were never shown — so the model reported them as not recorded, twice, while
holding them.

Fixed by collapsing hits to one result per page and returning the **whole 4 KB
record** instead of a snippet. Four records ≈ 4.5k tokens ≈ $0.003 — less than
`get_screen_context` already returns on an ordinary message.

**Every failure in this plan after the timeline was built was the same mistake:
storing the right data and handing the model the wrong slice of it.** Titles
without content; then the first 6 lines of a page whose first 6 lines are
navigation; then 240 characters picked by a naive string match. Three versions
of one bug, each diagnosed from the database — which looked fine every time.

**The lesson: read what the TOOL returns, not what the table contains.** The
database was never wrong.
