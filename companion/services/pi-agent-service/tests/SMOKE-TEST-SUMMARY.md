# Terminator SDK — Smoke Test Results & Agent Capabilities

> **Nov 2026 — read this first.** The agent no longer clicks, types or presses
> keys through Terminator. Those go through the engine's own hands
> (`routelio-engine/src/hands/`), which act on refs, work in the background and
> verify the result; Terminator is now used only to *launch* apps.
>
> So the `smoke-test-*.ts` files below still validate the Terminator SDK, but
> they no longer cover what the agent does. The tests that do:
>
> | Test | What it proves |
> |---|---|
> | `smoke-hands.ts` | The hands on real windows — every step checked against a fresh read of the accessibility tree, plus "the foreground and cursor never moved" |
> | `e2e-agent-actions.ts` | The real model driving them, and reporting a refused / no-change step truthfully |
> | `test-action-format.ts` | What the model is told after an action (unit) |
>
> The "Agent Tool Gaps" and known-issues tables further down describe the old
> Terminator-backed tools and are kept for history.

## Summary

14/14 smoke tests passed. The Terminator SDK (`@mediar-ai/terminator`) is validated and ready for agent tool integration.

---

## Validated Capabilities

| Capability | Tests | Key API | Notes |
|---|---|---|---|
| Click (left/right/double) | #1, #6, #9 | `click()`, `clickAtBounds()` | Use `invoke()` over `click()` for buttons/links (DPI-safe) |
| Type text | #2, #4 | `typeText()` | Always pass `{ restoreFocus: false, clearBeforeTyping: false }` |
| Press keys / combos | #3, #5 | `pressKey()` | Format: `"{Ctrl}{Home}"` not `"{Ctrl+Home}"` |
| Open / close apps | #1-#4, #14 | `openApplication()`, `pressKey("{Alt}{F4}")` | Edge needs try/catch (multi-process PID mismatch) |
| Drag (text selection) | #7, #8 | `mouseDrag()` | Works for text; file drag untested (not needed) |
| Scroll | #10, #11 | `element.scroll(dir, amount)` | `amount=1` = one page. Uses ScrollPattern, key fallback |
| Read element text | #12 | `.name()`, `.getValue()`, `.text(1)` | `.name()` for labels, `.getValue()` for inputs, `.text(1)` general |
| Browser interaction | #13 | `openApplication` + `invoke()` | Navigate via Ctrl+L → URL → Enter. `invoke()` for links |
| Window management | #14 | `maximizeWindow()`, `minimizeWindow()`, `activateWindow()` | Snap: `Win+Left/Right` + `{Escape}` to dismiss Snap Assist |
| Locator queries | All | `locator("role:Button\|Bold")` | Pipe syntax preferred. `&&` also works. `AND` does not. |

**Skipped** (not needed for agent): Hover/tooltips (agent reads accessibility tree instead), file drag-and-drop (keyboard copy/paste is more reliable).

---

## Known Issues — Quick Reference

| # | Issue | Fix | Impact |
|---|---|---|---|
| 1 | `restoreFocus: true` steals focus | Always pass `{ restoreFocus: false }` | High — affects all actions |
| 2 | Key combo format bug in `press-key.ts` tool | Use `"{Ctrl}{Home}"` format; fix `normalize_key` | High — combos silently fail |
| 3 | Locator `AND` invalid | Use pipe `role:Button\|Bold` or `&&` | Medium |
| 4 | Right-click centers on large elements | Use `clickAtBounds()` with exact position | Low |
| 5 | Bold button locator slow with many tabs | Increase timeout to 5s+ | Low |
| 6 | Cold-start keystroke dropping | Wait for element readiness; agent ReAct loop handles naturally | Low |
| 7 | Explorer locator ambiguity (multi-window) | Verify `role()` is `"Window"` | Low |
| 8 | 0KB screenshots on Explorer Home | Cosmetic — scroll works fine | Cosmetic |
| 9 | ClickablePoint wrong at 150% DPI | Use `invoke()` for small targets | Medium |
| 10 | Edge multi-process PID mismatch | Catch error, find via `applications()` | Low |
| 11 | Snap Assist interferes after Win+Left/Right | Press `{Escape}` after each snap | Low |

---

## Agent Tool Gaps (To Build)

| Priority | Tool | What's Needed |
|---|---|---|
| 🔴 P0 | Fix `press-key.ts` | Fix `normalize_key` — key combos silently fail |
| 🔴 P0 | `invoke-element` | New tool — UIA InvokePattern, DPI-safe click for buttons/links |
| 🟡 P1 | `click-element` upgrade | Add `clickType` param (Left/Right/Double) |
| 🟡 P1 | `scroll-element` | New tool — `element.scroll(direction, amount)` |
| 🟡 P1 | `read-element` | New tool — `.name()`, `.getValue()`, `.text(1)` |
| 🟢 P2 | `drag-element` | New tool — keyboard selection works as fallback |

---

## Agent Capability Assessment

### ✅ High Confidence — Works Well

| Use Case | Why |
|---|---|
| **Data entry** (any app) | Repetitive, structured, text-heavy — perfect match |
| **Web research & extraction** | Navigate pages, read content, compile results |
| **Browser form filling** | Login, signup, search, submit — all via type + click/invoke |
| **Report generation** | Read from source → format in Word/Excel |
| **Email / messaging** | Compose, send, file — keyboard/click based |
| **File management** | Explorer navigation, copy/paste, rename via menus |
| **Software installation** | Click through wizard dialogs (Next → Next → Finish) |
| **System settings** | Open Settings, navigate, toggle switches |
| **Invoice/receipt processing** | Open PDFs, extract data, enter into systems |
| **Repetitive multi-step tasks** | Same 10-step workflow × 100 — agent's sweet spot |

### ⚠️ Medium Confidence — Works With Limitations

| Use Case | Limitation |
|---|---|
| Complex spreadsheets | Loses track of position in large sheets; error compounding |
| Multi-app workflows | Window switching increases risk of wrong-window clicks |
| Custom UI software | Apps without proper accessibility tree can't be targeted |
| Long task chains (30+ steps) | LLM reasoning degrades; errors compound |

### ❌ Cannot Do

| Use Case | Why |
|---|---|
| Video editing | Needs visual judgment, pixel-precise timeline work, can't "watch" video |
| Image/graphic design | Drawing, color matching, layout — no visual feedback loop |
| Gaming / 3D apps | Real-time input, custom renderers, no accessibility tree |
| Visual QA | "Does this look right?" — agent can't judge visually |

### Key Insight
> The agent's sweet spot is **structured, text-based, repetitive tasks with clear success criteria**. If a human can describe the task as a step-by-step checklist, the agent can likely do it.

---

## Test Files

All in `companion/services/pi-agent-service/tests/`:

| # | File |
|---|---|
| 1 | `smoke-test-calculator.ts` |
| 2 | `smoke-test-calculator-typing.ts` |
| 3 | `smoke-test-calculator-close.ts` |
| 4 | `smoke-test-notepad.ts` |
| 5 | `smoke-test-notepad-bold.ts` |
| 6 | `smoke-test-notepad-bold-mouse.ts` |
| 7 | `smoke-test-notepad-drag.ts` |
| 8 | `smoke-test-notepad-triple-click.ts` |
| 9 | `smoke-test-notepad-rightclick.ts` |
| 10 | `smoke-test-explorer-scroll.ts` |
| 11 | `smoke-test-explorer-scroll-home.ts` |
| 12 | `smoke-test-read-element.ts` |
| 13 | `smoke-test-browser-open-navigate-click.ts` |
| 14 | `smoke-test-window-management.ts` |

Run any test: `npx tsx tests/<filename>`