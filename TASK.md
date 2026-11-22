# TASK — what we're working on right now

> This file covers the **active** piece of work only. It gets rewritten when we
> start something new — it is not a running log of everything we've ever planned.
> The detail lives in the plan doc it points at (see [`plans/`](plans/)).
> The long-term direction lives in [`PLANNING.md`](PLANNING.md).

**Updated:** 16 Nov 2026

---

## Active

**Nothing in progress — the `exp/fable-free-run` branch is waiting for your
review.** It was an unsupervised run; nothing on it has been through a
checkpoint with you. Read [`docs/fable-run.md`](docs/fable-run.md) first: the
critique, what was built, how it was verified, and what's risky.

In one line: **the agent now acts in the background and tells the truth about
it, and Chat is real.** Clicks and typing go through the engine, don't move
your mouse or take focus, and every step ends in a verdict you can see.

**Feedback 1–5 (17–22 Nov) are addressed** — sections 10–14 of the run doc.
Latest (§13): a live read names the toggles, menus and tabs that can hide
more, and the agent may look behind them instead of guessing.

**Feedback 1 (17 Nov)** — section 10 of the run doc: the root
cause of each Calculator failure, what changed, and the pass rate over
repeated runs. Elements are now named instead of addressed by ref, a key
sequence is one call, and the result is checked against what you asked for
before the feed says "Verified".

To judge it: close the app, `cargo build` in `routelio-engine` (the engine
changed), then `npm run tauri dev`, wait for "Ready", and ask it to work
something out in Calculator — including the sums that failed for you.

## After that — my recommendation, in order

1. **Decide whether to keep the branch.** The engine change is large
   (`routelio-engine/src/hands/`). If you keep it, `PLANNING.md` and
   `TECHSTACK.md` need updating — they still describe Terminator as the hands
   and Phase 3 as needing a virtual desktop, which native apps no longer do.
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
| **Feedback 2–5**: values entered as values + provenance guard; diagnose before retry; checker judges multi-part requests; look behind toggles/menus/tabs; Notepad's menus readable, no guessed shortcuts | Nov 18–22, 2026 | [`docs/fable-run.md`](docs/fable-run.md) §11–14 |
| **Feedback 1 — Calculator reliability**: elements by name, sequences in one call, result check, minimised-app fix | Nov 17, 2026 | [`docs/fable-run.md`](docs/fable-run.md) §10 |
| **Hands in the engine + real Chat** — ref-based, background, verified actions; live action feed; 16 KB memory cap. Unreviewed | Nov 15–16, 2026 | [`docs/fable-run.md`](docs/fable-run.md) (supersedes plans [03](plans/03-live-chat.md) and [04](plans/04-honest-actions.md)) |
| **Memory timeline** — activity recording + `what_happened` + keyword search over real page content. Replaced an embedding pipeline that was 1000× over budget | Sept 20–22, 2026 | [`plans/05-memory-timeline.md`](plans/05-memory-timeline.md) |
| **Clock fix** — the engine stores UTC and that raw string was shown to the model, which reads it as the current time. Now localised. Storage unchanged | Sept 19, 2026 | — (small fix, `screen.ts` + `tests/test-local-time.ts`) |
| Live read on demand — fixes stale "right now" answers | built Aug 2026, verified Sept 2026 | [`plans/02-live-read.md`](plans/02-live-read.md) |
| Action layer — the four tools shipped, but **not reliable**: no verify-after-action, no disabled-element handling. *Replaced Nov 2026* | Feb 2026 | [`plans/01-action-layer.md`](plans/01-action-layer.md) |
| Semantic memory — sqlite-vec + FTS5 hybrid search | Feb 2026 | — |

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
