# TASK — what we're working on right now

> This file covers the **active** piece of work only. It gets rewritten when we
> start something new — it is not a running log of everything we've ever planned.
> The detail lives in the plan doc it points at (see [`plans/`](plans/)).
> The long-term direction lives in [`PLANNING.md`](PLANNING.md).

**Updated:** 29 Sep 2026

---

## Active

**Nothing in progress.** [`plans/05-memory-timeline.md`](plans/05-memory-timeline.md)
closed 22 Sept — all three checkpoints passed.

Memory works end to end: *"what was I doing past 30 mins"*, verbatim course
definitions, an exact YouTube comment with its username. **513 KB/hour** of disk
(was 22.6 MB/hour), **zero** API cost in the read path.

## Parked

- **[`plans/03-live-chat.md`](plans/03-live-chat.md)** — the live action feed.
  Step 1 was built and reverted at checkpoint 1; the feature isn't needed while
  the work is mostly asking questions rather than driving long action chains.
  Revisit when silent action failures start costing time. If it comes back, the
  Chat view gets its own connection to the agent rather than changing
  `pi_agent.rs`, which is the path currently validated and working.

## After that — my recommendation, in order

0. **Raise the timeline storage cap to 16 KB** *(small, do this first)*.
   Measured 29 Sept on a Cisco course session: the accessibility tree captured
   the lab questions and lesson body in **52–201 separate captures**, and
   **zero** reached the timeline. The raw tree is 22–72 KB; we store the first
   4 KB, and the first 4 KB of that page is the course-outline sidebar. The
   lesson body is cut every time.

   | cap | stored total | vs now | lab question survives? |
   |---|---|---|---|
   | 4 KB (current) | 1.06 MB | 1.0x | **no** |
   | **16 KB** | 3.03 MB | **2.9x** | **yes** |
   | 32 KB | 3.32 MB | 3.1x | yes |
   | none | 4.85 MB | 4.6x | yes |

   513 KB/hour becomes ~1.5 MB/hour; a 7-day week is ~84 MB against a 1 GB
   budget. We capped prematurely — disk was never the constraint.

   **Consider also:** the cap keeps the *first* 4 KB, and on a real page the
   first N is navigation. Same positional mistake as the display bugs, one layer
   down. Raising the cap fixes the symptom; dropping nav before capping would
   fix the cause. The boilerplate learner misses it here because it keys on
   distinct window titles, and this is a single-page app whose title never
   changes.

1. **Stop recording ourselves** *(small)*. Routelio's own window is ~58% of
   timeline rows (38% of bytes — its rows are small). Its live "Last Sync" clock
   changes every capture, so session-dedup can't collapse them. Timeline only —
   perception must keep working, since asking about Routelio should still answer.
2. **Hear the founder's action-layer problem.** He's had one in hand since
   20 Sept and hasn't described it yet. The steel business needs *acting*, not
   remembering — so this probably outranks anything below.
3. **Tier 2 summaries** (`docs/design/memory-layer.md` Part 3). Needed before
   "what did I do last Tuesday" works — a week of raw rows is too many to hand a
   model. It's also where embeddings come back **cheaply**: embed summaries, not
   raw captures (~5K tokens/hour instead of 13.2M).
4. **Change detection / the watch loop** — unchanged from before; still the
   foundation for anything proactive, still wedge-agnostic.

**What I'd resist *for now*:** OCR, screenshots, audio — meaning "not next",
not "never". The founder proposed an OCR-primary memory, with good reasoning:
the accessibility tree shows offscreen state, so it isn't "what a human saw".

But twice now the evidence has said the tree already had what was missing —
the YouTube comments were in all 13 captures, and the Cisco lab questions in
52–201. **We are discarding ~95% of what we already capture.** Adding another
capture source before we stop throwing away the first one would be building on
sand.

Revisit OCR when we hit content the tree genuinely cannot see — a PDF in a
viewer, a video frame, a diagram. That's the vision layer's OCR route, not
memory's.

### Memory's known gaps (accepted, not bugs)

- ~~**4 KB per stored row**~~ — now the top recommendation above; measured, and
  it is costing real answers (lab questions, quiz questions, lesson body).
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
| **Memory timeline** — activity recording + `what_happened` + keyword search over real page content. Replaced an embedding pipeline that was 1000× over budget | Sept 20–22, 2026 | [`plans/05-memory-timeline.md`](plans/05-memory-timeline.md) |
| **Clock fix** — the engine stores UTC and that raw string was shown to the model, which reads it as the current time. Now localised. Storage unchanged | Sept 19, 2026 | — (small fix, `screen.ts` + `tests/test-local-time.ts`) |
| Live read on demand — fixes stale "right now" answers | built Aug 2026, verified Sept 2026 | [`plans/02-live-read.md`](plans/02-live-read.md) |
| Action layer — the four tools shipped, but **not reliable**: no verify-after-action, no disabled-element handling | Feb 2026 | [`plans/01-action-layer.md`](plans/01-action-layer.md) |
| Semantic memory — sqlite-vec + FTS5 hybrid search | Feb 2026 | — |

## Known limitations (not bugs — accepted, documented)

- **No product UI.** `Widget.svelte` (a dev test panel) is the only view wired to
  the backend. Hub, Chat, Brain, Rewind and Settings render mock data. Plan 03
  starts fixing this with Chat.

- **Context pollution:** a text-heavy window makes the model answer from the
  dominant *text* instead of the structural fact. Real fix is OCR/screenshot
  escalation — deferred. Prompt fixes were tried and reverted.
- **Virtualization:** File Explorer and similar XAML apps expose a sparse tree
  until activated. The action layer's activate-before-act sidesteps it.
- **Huge trees:** VS Code's UIA tree ≈ 370k tokens. Handled by depth/char caps.
- **Audio:** not started. Screenpipe's audio engine is parked (unresolved VAD bug).
