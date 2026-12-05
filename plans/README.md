# Plans

One file per piece of work. **A plan is written and agreed before any code gets
touched** — that's the point of this folder. The plan is also its own tracker:
status lives in the header, so it can't drift out of date the way a separate
to-do list does.

**A plan closes; it doesn't get reopened.** If the work turns out to be bigger
than the plan asked for, that's a *new* plan — a doc that can be extended forever
stops being a plan and becomes the stale to-do list we just got rid of. Plan 01
is the worked example: it shipped everything it asked for and still left the
feature unreliable, because it never wrote down what "working" meant.

**Layers vs slices.** A whole layer (the eyes, the hands) is too big to plan at
once — it lives in [`docs/design/`](../docs/design/) as long-lived thinking. A
plan is one shippable *slice* of one. `02` was one slice of the vision layer,
not the vision layer.

| Plan | Status |
|---|---|
| [01 — Action Layer: first tools](01-action-layer.md) | closed Feb 2026 — shipped the tools, **not** a reliable action layer |
| [02 — Live Read On Demand](02-live-read.md) | done Aug 2026, verified Sept 2026 |
| [03 — Live Chat](03-live-chat.md) | **parked** — step 1 built then reverted; the live feed isn't needed yet |
| [04 — Honest Actions](04-honest-actions.md) | **on hold** — live testing disproved most of it |
| [05 — Memory Timeline](05-memory-timeline.md) | ✅ **done** (22 Sept 2026) — the timeline, `what_happened`, keyword `search_memory` |
| [06 — Type through the app, read the formatting](06-see-what-the-tree-cant.md) | ✅ **done** (1 Dec 2026) — documents report formatting; real keystrokes for documents; checker evidence rule |
| [07 — Remove RapidOCR and the dead OCR code](07-remove-rapidocr.md) | ✅ **done** (3 Dec 2026) — RapidOCR, OCR client and 7 dead engine options removed |
| [08 — Remove the switched-off embedding pipeline](08-remove-embedding-pipeline.md) | ✅ **done** (5 Dec 2026) — ~1,330 lines + sqlite-vec; `meta` moved to the timeline schema |
| [09 — Remove the "LLM Test" page and the old chat path](09-remove-llm-test-page.md) | ✅ **done** (5 Dec 2026) — ~1,800 lines, 7 Rust deps; app warnings 6 → 0 |
| [10 — Agent service review: the safe fixes](10-agent-review-safe-fixes.md) | ✅ **done** (5 Dec 2026) — retention bug fixed with a test; model input proven byte-identical |

**Numbers are IDs, not rankings.** A plan gets its number the day it's written,
in the order work *started*, and it never changes — otherwise every reference to
it rots. So a lower number finishing later than a higher one is fine and
expected.

## The format

Copied from a plan that worked well on another project — kept at
[`docs/reference-plan-example.md`](../docs/reference-plan-example.md) as the
reference. A plan has:

- **A header line:** `**Status:** … · **Depends on:** … · **Unlocks:** …`
- **Why this first** — the reason we're doing it now, not just what it is
- **The design** — what it is and how it behaves, in plain language
- **Tech + code layout** — where the files go
- **Steps and checkpoints** — numbered steps, with 🟡 **checkpoints** where
  work stops and the founder judges it before we continue
- **Done when** — a checklist that decides when it's finished
- **Not in this plan** — what we're deliberately leaving out
- **Open questions** — what we don't know yet, instead of guessing

The checkpoints are the part that matters. They're where "is this actually
good?" gets asked while it's still cheap to change.

## Where other docs live

- **Why a layer exists / what it must do** → [`docs/design/`](../docs/design/)
- **How the system fits together today** → [`docs/architecture.md`](../docs/architecture.md)
- **What's being worked on right now** → [`TASK.md`](../TASK.md)
- **The overall product plan** → [`PLANNING.md`](../PLANNING.md)
