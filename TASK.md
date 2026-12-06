# TASK — what we're working on right now

> This file covers the **active** piece of work only. It gets rewritten when we
> start something new — it is not a running log of everything we've ever planned.
> The detail lives in the plan doc it points at (see [`plans/`](plans/)).
> The long-term direction lives in [`PLANNING.md`](PLANNING.md).

**Updated:** 6 Dec 2026

---

## Active

**Project cleanup** — done and committed 5 Dec 2026. Removed what
isn't used, checking each step didn't break what works.

- ✅ Step 1 — a clean root: reference clones moved to `_reference/`, the unused
  screenpipe tree and empty folders deleted.
- ✅ Step 2 — [plan 07: remove RapidOCR](plans/07-remove-rapidocr.md).
- ✅ Step 3 — junk sweep: the 14 old Terminator smoke tests + their summary
  (app launching stays covered by `e2e-calculator.ts`), `tests/gemini.md`,
  the engine's copied `src/README.md`, the broken `examples/test_easy.rs`,
  stale `pi-agent-service/dist/`.
- ✅ Step 4 — [plan 08: remove the embedding pipeline](plans/08-remove-embedding-pipeline.md).
- ✅ Step 5 — [plan 09: remove the "LLM Test" page](plans/09-remove-llm-test-page.md).
- ✅ Step 6 — leftovers: the stray `routelio-engine/_db` (190 MB, a hand-run
  test), the outdated agent README, dead `build`/`start` scripts, two unused
  stores, the empty `ocr_text` table, plan 05's index line.

**Cleanup is finished** (committed). Restructuring (e.g. splitting `uia.rs`,
1,198 lines) is deliberately not part of it.

**Code review, one part at a time** — is the logic sound, readable, needed?
Only behaviour-preserving fixes unless there's a real failure; nothing the
model sees changes without before/after perception tests.
- ✅ Agent service — [plan 10](plans/10-agent-review-safe-fixes.md): a bug
  fixed with a test, an unused setting removed, dead code and wrong comments; model input proven identical.
- ✅ Engine hands (`hands/`, 16 files, ~4,600 lines) — no bugs found. Small
  fix, no plan: removed idle-time tracking left over from the dropped "wait
  for the user to stop typing" feature (nothing read it); two wrong comments
  (typing speed, what screenshots are for). `smoke-hands.ts` 41/41 before and
  after; 89 engine tests pass.
- ✅ Dead `/capture` route removed (`http.rs`, + the old window matcher in
  `uia.rs`). Checked: no caller in code, tests or scripts; replaced by
  `/snapshot` on 15 Nov (commit eebaebb); 0 requests in the engine logs.
  After: `/capture` 404, agent live read works, `smoke-hands.ts` 41/41.
- ✅ Rest of the engine (`uia.rs`, `capture.rs`, `db.rs`, `main.rs`) — no bugs.
  **Left unchanged on purpose** (founder, 6 Dec: too risky for the capture
  loop): the diff gate looks up the window name twice per tick and keeps an
  unused copy of the tree; `description`/`label` are never filled; a few
  stale comments. Works as is.
- ✅ The app — no bugs. Fixed: Chat said "watching your screen" after Watch
  was turned off (it now reads the live engine status; checked by screenshot
  with the engine on and off). Tidied: view type copied 4×, `.env` loop
  written twice, 3 stale comments. Left alone: the 3030/3041 port check
  (fixing it would stop the app starting while an old engine runs).

**Code review finished** (6 Dec 2026). Next: Shadow Mode (item 2 below).
- **Parked (founder, 5 Dec):** raw captures (`uia_trees`) are kept forever —
  93 of the database's 94 MB, incl. private windows the timeline refuses.
  Leave as is until the product is further along.

Shadow Mode (item 2 below) after the review.

## After that — my recommendation, in order

1. ~~**Code review of the hands.**~~ Done 2 Dec; findings parked in
   [plan 06](plans/06-see-what-the-tree-cant.md) "Known issues".
2. **Shadow Mode is now buildable.** A recorded workflow needs replay you can
   verify without stealing the screen; that's what exists now. This is the
   steel-business feature. Needs a plan, and your action-layer problem from
   20 Sept heard first.
3. **A goal check at the end of a task.** Every step can be verified and the
   answer still be wrong (see "unfinished or risky" in the run doc).
4. **Approval gates** before destructive steps — more important now that it
   can act where you aren't looking.
5. **Prove it on a browser.** Untested beyond the app's own WebView.
6. **Stop recording ourselves** *(small, carried over)*. Routelio's own window
   is ~58% of timeline rows. Timeline only — perception must keep working.
7. **Tier 2 summaries** and **the watch loop** — unchanged from before.

**What I'd still resist for now:** OCR, screenshots, audio — "not next", not
"never". The reasoning from September stands: we were discarding most of what
we already captured.

### Memory's known gaps (accepted, not bugs)

- ~~**4 KB per stored row**~~ — raised to 16 KB (Nov 2026). It still keeps the
  *first* 16 KB; dropping navigation before capping would fix the cause.
- **Foreground window only** — arguably correct for a memory of what you saw.
- **Keyword search only** — FTS matches words, not meaning. "That thing about
  recovery planning" won't find a page that says "business continuity". Tier 2
  closes this.

### The process lesson from 20–22 Sept

Every failure after the timeline was built was the same bug: **storing the right
data and handing the model the wrong slice of it.** Titles with no content; then
the first 6 lines of a page whose first 6 lines are navigation; then 240
characters picked by matching the query's *first word* against the *first*
matching line. Three versions of one mistake, each diagnosed from the database —
which looked correct every time.

**Read what the TOOL returns, not what the table contains.**

## The open decision (blocks Tier 2, not the work above)

> **Which customer do we build for first?**
> `docs/design/vision-layer.md` Part 3 calls this "the wedge".
>
> - **Path A — Businesses** (the steel business): OCR, then action reliability,
>   then input capture for Shadow Mode. Plays to our strongest position — crusty
>   internal Windows apps are the best case for the accessibility tree and the
>   worst case for pixel-based competitors.
> - **Path B — Students & self-learners**: vision-model route (video, slides,
>   diagrams), then audio, then summaries over time. Emptier market, but the most
>   new machinery, and audio is a whole separate stack.

## Recently finished

| What | When | Plan |
|---|---|---|
| **App review**: Chat's "watching" status now live; small tidy-ups. Tests 35/35, type check 0, verified by screenshot | Dec 6, 2026 | — (small fix) |
| **Dead `/capture` route removed** (+ its window matcher, 120 lines). No callers since 15 Nov, 0 requests in logs; live reads verified through `/snapshot` | Dec 5, 2026 | — (small fix) |
| **Engine hands review**: no bugs; dead idle-time tracking removed, two comments corrected. `smoke-hands.ts` 41/41 before and after | Dec 5, 2026 | — (small fix) |
| **Agent service review**: memory retention date bug fixed (with a test); unused checker setting removed; unused `/status`, `conversationId`, dead cap removed; ~10 wrong comments fixed. Tool output byte-identical before/after | Dec 5, 2026 | [`plans/10-agent-review-safe-fixes.md`](plans/10-agent-review-safe-fixes.md) |
| **Removed the "LLM Test" page** and everything only it used: old `chat.rs`, LLM settings, the memory-sync loop, `agent_chat`, 7 Rust deps; ~1,800 lines. Real app verified start to exit | Dec 5, 2026 | [`plans/09-remove-llm-test-page.md`](plans/09-remove-llm-test-page.md) |
| **Removed the embedding pipeline**: worker, hybrid search, chunker, OpenAI embeddings client, sqlite-vec; ~1,330 lines. `meta` now created by the timeline schema (test added). Timeline verified on the real DB | Dec 5, 2026 | [`plans/08-remove-embedding-pipeline.md`](plans/08-remove-embedding-pipeline.md) |
| **Removed RapidOCR**: the Python server, the engine's OCR client and frame gate, 7 ignored engine options, the `ocr_text` table setup; 854 lines. Hands smoke test 41/41 | Dec 3, 2026 | [`plans/07-remove-rapidocr.md`](plans/07-remove-rapidocr.md) |
| **Type through the app, read the formatting**: documents report bold/italic/underline/strikethrough from Windows; Notepad-style documents get real keystrokes; text shown as escaped strings; the result check only confirms what it can see. Calculator, Notepad formatting, saving and the test form all right | Nov 30 – Dec 1, 2026 | [`plans/06-see-what-the-tree-cant.md`](plans/06-see-what-the-tree-cant.md) |
| **Cost per task**: every chat task logs its cost, split into agent / check / repair / own_up, to `logs/task-costs.jsonl`. First step before the action-layer redesign (UFO study: the model judges each step from before/after screenshots) | Nov 30, 2026 | — (small: `task-cost.ts`, `tests/test-task-cost.ts`) |
| **Feedback 2–5**: values entered as values + provenance guard; diagnose before retry; checker judges multi-part requests; look behind toggles/menus/tabs; Notepad's menus readable, no guessed shortcuts | Nov 18–22, 2026 | [`docs/fable-run.md`](docs/fable-run.md) §11–14 |
| **Feedback 1 — Calculator reliability**: elements by name, sequences in one call, result check, minimised-app fix | Nov 17, 2026 | [`docs/fable-run.md`](docs/fable-run.md) §10 |
| **Hands in the engine + real Chat** — ref-based, background, verified actions; live action feed; 16 KB memory cap. Unreviewed | Nov 15–16, 2026 | [`docs/fable-run.md`](docs/fable-run.md) (supersedes plans [03](plans/03-live-chat.md) and [04](plans/04-honest-actions.md)) |
| **Memory timeline** — activity recording + `what_happened` + keyword search over real page content. Replaced an embedding pipeline that was 1000× over budget | Sept 20–22, 2026 | [`plans/05-memory-timeline.md`](plans/05-memory-timeline.md) |
| **Clock fix** — the engine stores UTC and that raw string was shown to the model, which reads it as the current time. Now localised. Storage unchanged | Sept 19, 2026 | — (small fix, `screen.ts` + `tests/test-local-time.ts`) |
| Live read on demand — fixes stale "right now" answers | built Aug 2026, verified Sept 2026 | [`plans/02-live-read.md`](plans/02-live-read.md) |
| Action layer — the four tools shipped, but **not reliable**: no verify-after-action, no disabled-element handling. *Replaced Nov 2026* | Feb 2026 | [`plans/01-action-layer.md`](plans/01-action-layer.md) |
| Semantic memory — sqlite-vec + FTS5 hybrid search. *Switched off Sept 2026, removed Dec 2026 (plan 08)* | Feb 2026 | — |

## Known limitations (not bugs — accepted, documented)

- **One real view.** Chat is wired and is where the app opens. Hub, Brain,
  Rewind and Settings still render mock data.

- **Context pollution:** a text-heavy window makes the model answer from the
  dominant *text* instead of the structural fact. Real fix is OCR/screenshot
  escalation — deferred. Prompt fixes were tried and reverted.
- **Virtualization:** File Explorer and similar XAML apps expose a sparse tree
  until activated. The action layer's activate-before-act sidesteps it.
- **Huge trees:** VS Code's UIA tree ≈ 370k tokens. Handled by depth/char caps.
- **Audio:** not started. Screenpipe's audio engine is parked (unresolved VAD bug).
