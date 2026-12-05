# 10 — Agent service review: the safe fixes

**Status:** ✅ done (5 Dec 2026) · **Depends on:** nothing · **Unlocks:** the engine review

The first code review after the cleanup. Every file in
`companion/services/pi-agent-service/src/` was read (5 Dec 2026). The core —
`run-task.ts`, `result-check.ts`, the guards (provenance, shortcut, turn),
`engine-client.ts`, `action-format.ts`, the timeline's extract and boilerplate —
is clear and stays as it is.

## Why this first

Two real bugs, some dead code, and comments that describe code that no longer
exists. All of it can be fixed **without changing anything the model sees**.

## The rule for this plan

**The model must see exactly what it sees today.** Tool output, the system
prompt and tool descriptions don't change. Reason: this is the area where past
"fixes" made things worse and were reverted (docs/design/vision-layer.md, "Tried
and reverted"), and plan 05's rule stands — perception must not regress.

So these review findings are **left out on purpose** — they would change the
model's input, and each was inferred from reading code, not seen failing:
- `get_screen_context` appends "Other visible windows" from the stored list
  (stale, ≤12) — the source `list_windows` stopped using. Only with a real
  failure and `tests/check-perception.ts` before/after.
- `press_key` tells the model to name windows by app; the prompt says by title.
- `search_memory` returns more text than its code intends (its page cap never
  fires). The extra text may be helping, so the output stays as it is.

## What changes

**Bugs**
1. `timeline/retention.ts:49` — the age limit compares timestamps as text
   (`ended_at < datetime('now', …)`). Stored stamps have a `T`, the cutoff a
   space, so rows from the cutoff day survive up to a day past the 7-day
   limit — the bug `what-happened.ts` already documents and avoids. Fix:
   `julianday()` on both sides, as there.
2. `result-check.ts:154` — `ROUTELIO_CHECKER_THINKING` isn't validated; a typo
   makes every check error and every task "unclear", silently. Validate it like
   `AGENT_THINKING` (fall back to `medium`).

**Dead or duplicated logic** (no output change)
3. `search-memory.ts:167,182` — remove `MAX_PAGES` and the `lines.length > …`
   condition that never fires; fix the comment (rows are 16 KB, not 4 KB).
4. `server.ts` — remove `GET /status` (nothing calls it); drop `conversationId`
   (always "default" — one conversation, the app never sends one); the `done`
   frame stops carrying the last message and the error frame stops carrying a
   stack trace (the app reads neither: `client.ts:61-65`). Update `ui-events.ts`
   wording to match.
5. `screen-context-summary.ts` — the stored-summary path reuses `short()`
   instead of repeating it inline.
6. `agent.ts` — `createAgent` uses `requireApiKey()` instead of repeating it.
   `result-check.ts:228` — drop `reasoning: true`, which the model already has.

**Comments that are wrong**
7. "DEEPSEEK_API_KEY" (`agent.ts`, `index.ts`) → OpenAI; the gpt-5.4-mini note
   moves onto `chatModel`; history pruning's reason (gpt-4o-mini's 128k window)
   → cost and speed; `formatNodeLine`'s doc comment moves back above it
   (`screen-utils.ts`); `screen.ts` header + docstring (it also reads live) and
   the leftover OCR tombstone; "from SQLite" / "chat.rs" / "the Rust side reads
   it" in `server.ts`, `screen-context-summary.ts`, `ui-events.ts`;
   `result-check.ts` header says one thing twice; `press-key.ts`
   "type_text-with-ref" → "with a field" (internal comment — the tool
   description itself is not touched).

## Steps and checkpoints

1. **Before:** with the engine off (database still), save the output of
   `search_memory`, `what_happened`, `get_screen_context` (stored),
   `list_windows` (fallback) and the screen summary, for a fixed set of inputs,
   from the real database.
2. **Retention test first** — fails on today's code, passes after the fix.
3. Make the changes.
4. **After:** the same outputs again, diffed against step 1 — must be
   identical (only the "captured N minutes ago" line may move with the clock).
   Typecheck, all unit tests. Engine + agent on the real database: timeline
   moves, `/memory/status` answers. One cheap `/chat` ("hi") to confirm the
   app's stream still ends cleanly.

🟡 **Checkpoint:** you look at the diff summary.

## Done when

- [x] Retention test: fails before, passes after
- [x] Checker setting — **dropped instead**: hardcoded `medium` (see below)
- [x] Tool outputs identical before/after (diff shown)
- [x] Typecheck clean; all unit tests pass; live run clean; `/chat` stream ends with `done`
- [x] 🟡 Founder's checkpoint — the results below

## Not in this plan

- The three model-facing findings above.
- **The engine keeps every raw capture forever** (`uia_trees`, incl. incognito
  windows the timeline refuses to store). Found here; belongs to the engine
  review.

## Open questions

None.

## What happened (5 Dec 2026)

- **Model input unchanged, proven:** 12 tool outputs (`search_memory` ×4,
  `what_happened` ×3, `get_screen_context` ×3, `list_windows` and the screen
  summary on their stored fallbacks) recorded from the real database before
  any change — twice, identical — and again after: **byte-for-byte identical**
  (108,812 bytes).
- **Retention bug:** the new test failed on the old code (a row from the
  cutoff's own day, past the limit, survived) and passes with `julianday()`.
- **Checker setting:** first validated, then **removed** on the founder's
  review: only we ever edit `.env`, so guarding it was logic for a mistake
  that can't happen. `CHECKER_THINKING` is now the constant `"medium"` — what
  it always was — and `ROUTELIO_CHECKER_THINKING` is gone (architecture.md too).
- **Typecheck clean; all 9 unit-test files pass.** Engine + agent on the real
  database: timeline moving, `/memory/status` fine, `/status` now 404. One
  `/chat` "hi" ($0.0026): 15 `agent_event` frames shaped `{"event": …}`, then
  `done` `{}`; no `conversationId`, no stack trace; no errors.

**Two items reversed while doing it (both now left alone):**
- `result-check.ts` `{ ...model, reasoning: true }` is not redundant: it makes
  the checker reason whatever model it is given — the safeguard `judge()`'s
  comment argues for.
- `press-key.ts` "type_text-with-ref" is inside the tool's **description**,
  which the model reads — so by this plan's rule it isn't touched. Joins the
  model-facing list above.
