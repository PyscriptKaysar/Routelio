# Plan 04 — Honest Actions

> **Goal:** stop the agent reporting success when nothing happened. Today it
> clicks a greyed-out button, Windows reports the click as delivered, and it
> tells you *"Done, saved it!"* — the one failure mode the vision doc says kills
> trust.

**Status:** ✅ goal met a different way, Nov 2026 — superseded by the engine's hands; see [`docs/fable-run.md`](../docs/fable-run.md). Not built as written: instead of turning on Terminator's diff flag, actions moved into the Rust engine (act on a ref, re-read, return a verdict), which also made them run in the background · **Depends on:** [01](01-action-layer.md) (the tools) · **Unlocks:** Shadow Mode (a recorded workflow you can't verify is worthless); trustworthy Autopilot

---

## The finding that makes this small

`docs/design/vision-layer.md` Tier 1 budgets **change detection** as a
foundation costing *weeks*. For actions, **we already have it** —
`@mediar-ai/terminator` ships it:

```ts
// ActionOptions / ClickOptions
uiDiffBeforeAfter?: boolean   // capture UI tree before + after, compute diff
uiDiffMaxDepth?: number

// comes back on the result
uiDiff?: { diff: string; hasChanges: boolean }
```

It captures the tree before the action and after it, and hands back what
changed. We're passing `false` (the default) on every call today.

**Don't overclaim this.** It only covers *around an action Terminator performs*.
The **watch loop's** change detection — continuous, nobody acted, "did something
change while the user was working?" — is a different problem and is still
unbuilt. This plan does not touch it.

## What's broken now

- `isEnabled()` exists on every element and is **called nowhere**. Disabled
  button → clicked → reported as success.
- Nothing compares before against after. `click_element` waits 300ms and dumps
  the whole UIA tree as "Current screen state" — a dump, not a check.
- `type_text` and `press_key` return no state at all.
- **The system prompt states the opposite:** *"Each action response includes
  'Current screen state' — read it to verify the action worked."* True for one
  tool out of four.
- `click_element` never activates the target window first; `type_text` and
  `press_key` both do.

---

## Steps and checkpoints

1. **Refuse to act on a dead element.** Before clicking or typing, check
   `isEnabled()` (and `isVisible()`). If it's disabled, don't act — return a
   plain failure saying the element is disabled, so the model can say so or try
   something else.
   - 🟡 **Checkpoint 1 — does it admit failure?** Find a greyed-out button
     (Calculator's history when empty, or Notepad's Undo on a fresh file) and
     tell it to click that. It should tell you the button is disabled, **not**
     "Done".
2. **Turn on the diff.** Pass `uiDiffBeforeAfter: true` on click, type and
   press, with a bounded `uiDiffMaxDepth`. Report `hasChanges` and a trimmed
   diff in the tool result.
3. **Replace the tree dump.** `click_element`'s 300ms full-tree dump goes away —
   the diff says what changed in far fewer tokens and actually answers "did it
   work?".
   - 🟡 **Checkpoint 2 — can it tell the difference?** Two tests, back to back:
     a click that works (*"open Notepad, type hello"*) should report what
     changed; a click that does nothing (a disabled item, or clicking empty
     space) should report that nothing changed.
4. **Activate before clicking.** Bring the target window forward first, as
   `type_text` and `press_key` already do. Also realises virtualised trees
   (File Explorer).
5. **Make the system prompt true.** Describe what the tools actually return now.

**My own testing at each step:** `npx tsc --noEmit`, the existing smoke tests in
`tests/`, and I run each flow before showing you.

---

## Done when

- [x] Clicking a disabled element reports it as disabled, never as success
- [x] Every action says whether the screen changed
- [x] An action that changes nothing is clearly distinguishable from one that works
- [x] Action results are **smaller** than today's tree dump, not bigger
- [x] Latency per action hasn't noticeably grown — ~0.5s on small windows; big windows (VS Code) still slow
- [x] The system prompt describes what the tools actually do
- [ ] ~~Only `pi-agent-service` changes~~ — deliberately not: the engine is where it was done

## Not in this plan

The watch loop · continuous change detection · retries · confirmation gates for
destructive actions · undo · rate limiting · scroll · multi-monitor.

## What could go wrong

| Risk | Handling |
|---|---|
| **Latency.** The diff captures the tree twice per action. On a big window (VS Code ≈ 141k chars) that could add seconds | Bound it with `uiDiffMaxDepth`, and measure at checkpoint 2. If it's slow on big windows, make it opt-out for those rather than dropping it |
| Diff is noisy — clocks, blinking cursors, progress bars change constantly and would read as "something happened" | Look at real diffs at checkpoint 2 before trusting `hasChanges` blindly. May need a size threshold |
| `isEnabled()` is wrong on some custom apps — a usable button reported as disabled would block real work | Report and skip, but say *which* check refused, so it's obvious when the check itself is the problem |

## Open questions

1. **Should a disabled element be a hard refusal or a warning?** Refusing is
   safer; warning-and-acting-anyway survives apps that report `isEnabled` badly.
   Starting with refusal — easy to loosen.
2. **How much diff does the model need?** Full diff is the most useful and the
   most tokens. Might need a cap like the tree caps.
