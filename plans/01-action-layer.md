# Plan 01 — Action Layer: first tools

> **Goal:** give Routelio hands — click buttons, type text, press keys — so it
> goes from "I can see your screen" to "I can do things on your screen."

**Status:** closed (Feb 2026). It delivered **the tools**, not a reliable action
layer — see *What this plan did not deliver*. · **Depends on:** vision layer (the
UIA tree the tools target) · **Unlocks:** Shadow Mode, verify-after-action, skills

> **A note on why this says "closed" and not "done."** Every step in this plan
> shipped, but the plan never defined what *working* meant — it had no "Done
> when". So it could tick all eight boxes while the agent still couldn't tell
> whether a click landed. That's why plans now carry a "Done when" section
> (see [`README.md`](README.md)).

---

## The decision that mattered: whose UIA engine

Two options:

- **A — use Terminator's Node SDK** (`@mediar-ai/terminator`). Battle-tested UIA
  automation, large API surface, works today. Costs a ~50MB native dependency and
  a second UIA engine alongside our own.
- **B — build actions into our Rust engine** and expose them over HTTP/Tauri.
  One engine, full control — and a rewrite of something that already exists.
  Terminator's `engine.rs` alone is 175KB.

**Chose A.** It handles the parts that are genuinely hard and easy to get subtly
wrong: focus management, `SendInput`, UIA pattern invocation, clipboard-based
typing, coordinate normalisation and DPI scaling. We can still move to B later
once the tool designs are proven — the tool interface doesn't change.

Reference projects: **Terminator** (the action API and selector syntax we use),
**OpenClaw** (TypeBox tool schemas, same Pi agent runtime), **pi-mono** (the
`@mariozechner/pi-agent-core` loop, which handles tool calling for us).

---

## What got built

Four tools in `companion/services/pi-agent-service/src/tools/`, registered in
`agent.ts`:

| Tool | Parameters | Notes |
|---|---|---|
| `click_element` | `selector`, `windowName?`, `clickType?` (left/double/right) | Locates via Terminator selector (`name:Save`, `role:Button`), 5s timeout |
| `type_text` | `text`, `selector?`, `windowName?`, `useClipboard?`, `clearFirst?` | Activates the window first; clipboard mode for speed/accuracy |
| `press_key` | `key`, `selector?`, `windowName?` | Key combos — `Enter`, `Ctrl+S`, `Alt+F4` |
| `open_application` | `name` | Opens it, or activates it if already running |

`open_application` wasn't in the original plan — it was added during the build,
because launching an app by clicking around the desktop doesn't work when focus
stays on Routelio.

**Element targeting:** the model reads the compact UIA tree from
`get_screen_context`, picks an element by name and role, and passes a Terminator
selector. Terminator invokes the UIA pattern (InvokePattern for buttons,
ExpandCollapse for menus) and falls back to a coordinate click when no pattern
is available.

**Safety as built:** every action is logged; one action per tool call with the
model re-evaluating in between, so there are no unsupervised loops; the system
prompt tells it to describe destructive actions first.

---

## What this plan did not deliver

Verified against the code, Sept 2026:

- **No verify-after-action.** `click_element` waits 300ms and dumps the UIA tree
  back as "Current screen state". That is a *dump*, not a *check* — it never
  compares before against after, so "did it work?" is left to the model noticing
  something in a wall of text. `type_text` and `press_key` don't even do that.
- **No disabled-element handling.** `isEnabled` is checked nowhere. A greyed-out
  button gets clicked, reports success, and nothing happens.
- **No activate-before-act on `click_element`.** `type_text` and `press_key` call
  `activateApplication` first; the click tool doesn't. Relevant because activating
  a window also *realises* virtualised trees (File Explorer and similar).
- **No retry, no rate limit, no confirmation gate** for destructive actions, and
  no undo. All of that was deferred to "Phase 2 safety" and never built.

The Calculator smoke test stumbled on the first three
(`docs/archive/smoke-test-output.md`).

---

## Follow-ups — seeds for a future plan

**Verify after acting.** *(Open Interpreter's `computer_use/tools/computer.py`
takes a screenshot after every single action and feeds it back to the model.)*
Rather than dumping the tree, compare the screen before and after and report what
changed — or that nothing did. This is the same change-detection primitive the
watch loop needs, so building it once serves both
(`docs/design/vision-layer.md`, Tier 1).

**Handle the boring failure modes.** Disabled elements, missing elements,
elements that exist but aren't interactable. Right now all three look like success.

**Saved skills / macros.** *(Open Interpreter's `computer.skills`.)* When the
model works out a multi-step sequence, save it as a named skill and replay it
without rediscovering each step — fewer tokens, faster repeats. Feeds
`PLANNING.md` Phase 2 (Shadow Mode).

**Not doing:** scroll (click/type/key cover most cases), browser DOM automation,
vision-based clicking when UIA fails, multi-monitor.

---

## How it was verified (historical)

Manual, through the chat UI — these tools touch the real desktop, so automated
tests would mostly test mocks:

1. "Click the number 7 button in Calculator" → Calculator shows 7
2. "Type 'Hello World' in Notepad" → text appears
3. "Press Ctrl+A to select all in Notepad" → text selected

Plus a smoke check that the service builds, starts, and lists its tools on boot.

## Steps — all shipped

1. ~~Install `@mediar-ai/terminator`~~ ✅
2. ~~`click-element.ts`~~ ✅ · 3. ~~`type-text.ts`~~ ✅ · 4. ~~`press-key.ts`~~ ✅
5. ~~Register in `agent.ts` + update the system prompt~~ ✅
6. ~~Build and smoke test~~ ✅ · 7. ~~Manual testing with Calculator/Notepad~~ ✅
