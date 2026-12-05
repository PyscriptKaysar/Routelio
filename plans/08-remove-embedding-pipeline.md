# 08 — Remove the switched-off embedding pipeline

**Status:** ✅ done (5 Dec 2026) · **Depends on:** nothing · **Unlocks:** Tier 2 starts from its own design, not from leftovers

Step 4 of the project cleanup (after [07](07-remove-rapidocr.md) and the junk sweep).

## Why this first

Nothing uses embeddings. Raw-tree embedding was switched off in Sept 2026
([plan 05](05-memory-timeline.md)): ~13.2M tokens/hour, ~$50/month/user.
Memory has been the timeline since then — `search_memory` is keyword search
over `timeline_fts`, `what_happened` is plain SQL.

Checked on 3 Dec:
- `EMBED_RAW_TREES` isn't set, so the worker exits on start.
- Every embedding table in the real database has 0 rows, ever.
- The code is a closed loop. Outside itself it's reached only by `index.ts`
  (start/stop/create tables) and the `/memory/status` field.
  `hybrid-search.ts` is imported by nothing.
- The only call to the OpenAI embeddings API in the project is `embed.ts`.

**Tier 2 will embed again** (summaries, maybe local). It reuses little of
this: the worker and chunker are built for raw trees, and the tables are tied
to `uia_trees`. So it goes, with a pointer in the design doc so Tier 2 can
restore anything useful from git.

## The design

Nothing the user sees changes. Timeline, `search_memory`, `what_happened` and
the agent's tools are untouched.

**The trap:** the timeline worker stores its progress in the `meta` table
(`timeline/worker.ts:41-47`), and only the embedding schema creates `meta`.
Remove that schema without moving `meta` and the timeline breaks on any new
database. So `meta` moves into `initTimelineSchema` **first**, with a test.

## What gets removed

**Agent service** — `companion/services/pi-agent-service/`
- Whole files: `src/embedding-worker.ts` (462), `src/tools/hybrid-search.ts`
  (363), `src/extract-chunks.ts` (206), `src/embed.ts` (195), `src/schema.ts`
  (104), `tests/test-embedding-worker-off.ts`
- `src/index.ts`: the embedding schema setup and worker start/stop
- `src/server.ts`: the `embeddings` field in `/memory/status` (the `timeline`
  field stays)
- `src/db.ts`: sqlite-vec loading and `getReadonlyDb` (only hybrid search used
  it). `getWritableDb` stays — the timeline uses it
- `package.json`: `sqlite-vec` (via `npm uninstall`, so the lockfile follows)

**Moved, not removed:** `CREATE TABLE IF NOT EXISTS meta` → `timeline/schema.ts`.

**Your database** — `_db/routelio.db`: drop the four empty embedding tables
(`content_chunks`, `chunks_fts`, `chunks_vec`, `embedding_cache`). Reason:
`chunks_vec` is a sqlite-vec table, and once sqlite-vec is gone nothing can
open or drop it. So this runs **first**, while sqlite-vec is still installed,
after a backup copy, and only if all four still have 0 rows. `meta` stays.

**Comments and docs**
- Comments: `server.ts` (2), `pi_agent.rs:409`
- `docs/architecture.md`: the file table, the database section, the
  semantic-memory paragraph, `OPENAI_API_KEY` "and embeddings"
- `PLANNING.md` and `docs/design/vision-examples.md`: they say `search_memory`
  is hybrid semantic search. Wrong today; corrected to keyword search over
  the timeline
- `TECHSTACK.md`: sqlite-vec and embeddings lines
- `docs/design/memory-layer.md` Tier 2: one line — the old pipeline is in
  commit `d45e820` (`embed.ts`, `hybrid-search.ts`, `schema.ts`)

## Steps and checkpoints

1. **Database first.** App closed. Back up `_db/routelio.db`, confirm the four
   tables are empty, drop them.
2. **Move `meta`** into `initTimelineSchema`; add a test: a fresh database
   gets `meta`, and the timeline checkpoint can be written and read back.
3. **Remove** the code, the test and the dependency.
4. **Verify:** typecheck; all offline unit tests; start the agent service on
   its own against the real database with the engine running, and check
   `/memory/status` shows the timeline moving forward.
5. **Docs and comments.**

🟡 **Checkpoint:** you look at the result (or skip it, as with 07: the timeline
check in step 4 covers what the app would show).

## Done when

- [x] Backup taken; the four embedding tables dropped; `meta` and timeline
      data untouched
- [x] New test: a fresh database gets `meta` from the timeline schema
- [x] Typecheck clean; all offline unit tests pass
- [x] Agent service starts with no sqlite-vec / embedding messages;
      `/memory/status` shows the timeline advancing
- [x] No `embedding-worker`, `hybrid-search`, `sqlite-vec` or `EMBED_RAW_TREES`
      outside `docs/archive/`, `plans/05`, `plans/08` and the Tier 2 pointer
- [x] 🟡 Founder's checkpoint — covered by the live run below (founder asked for careful checks, not a manual run)

## Not in this plan

- **The Widget's "Embedding Model" setting** (`llm_settings.rs`, `Widget.svelte`).
  It does nothing, but it belongs to the old chat path — next step.
- **Tier 2.** Summaries and their embeddings get their own plan.

## Open questions

None blocking.

## What happened (5 Dec 2026)

- **Database:** backed up with SQLite's backup API to
  `_db/routelio.backup-2026-12-05.db` (same row counts, integrity ok). Dry run,
  then the four tables (and their internal sqlite-vec / FTS storage) dropped in
  one transaction. Timeline 78 rows, `uia_trees` 179 and `meta` unchanged;
  integrity check ok.
- **The trap, proven:** the new timeline test failed first with "no such table:
  meta", then passed once `meta` moved into `initTimelineSchema`. The worker's
  `readCheckpoint` / `writeCheckpoint` are now exported so the test uses the
  real functions.
- **Removed:** 5 source files + 1 test (~1,330 lines), `sqlite-vec` (lockfile
  lost exactly its 6 packages), `getReadonlyDb`.
- **Checks:** typecheck clean; all 9 offline unit tests pass. Engine + agent
  run together on the real database: the timeline resumed from checkpoint 179
  and moved to 182 (rows 78 → 80), no errors; no sqlite-vec or embedding lines
  at startup; agent shut down cleanly through `/shutdown`.
- **Docs:** `architecture.md` (file table now lists `timeline/`, database
  section), `PLANNING.md`, `TECHSTACK.md`, `vision-examples.md` (searching by
  description is now honestly "partly"), Tier 2 pointer in `memory-layer.md`.

**Follow-up:** ~~delete the backup~~ — deleted 5 Dec after the final checks.
