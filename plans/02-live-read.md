# Plan 02 — Live Read On Demand

> **Goal:** stop the agent reporting old screen state as current. Proven broken in
> testing: it said a terminal clock showed `10:21:27` when the real time was ~10:24.
> Fixes Tier 0 item 1 in `docs/design/vision-layer.md`.

**Status:** done — built 18 Aug 2026, verified by founder Sept 2026 (the terminal-clock test below passes) · **Depends on:** engine UIA walker · **Unlocks:** honest "right now" answers; prerequisite for anything proactive

## The problem in one line

The engine only captures the **foreground** window, but you have to focus
Routelio to ask it anything — so the window you're asking about is *never*
the one being captured.

For content that only changes when you touch it (a file in an editor) that's
harmless. For content that changes on its own (a terminal, a chat, an inbox)
the answer is simply wrong.

## The fix

Keep everything that works. Add **one** path: the agent can ask the engine to
capture a named window *right now*, instead of only reading the database.

```
today:   agent ──► SQLite ──► whatever was captured last
add:     agent ──► engine ──► capture that window now ──► fresh tree
```

The database is untouched — it stays the source for history, memory and every
question that doesn't need to be current.

## Who decides

**The LLM does**, via a `live` flag on `get_screen_context`.

The question carries the signal — *"right now"*, *"currently"*, *"yet"*,
*"still"* mean live; *"what's in X"* doesn't.

We don't hardcode a rule because the real distinction is whether the content
changes **on its own**, and that can't be read off the tree. The model can
usually tell from the question.

**Safety net:** the age of the data is shown on *every* read, live or not. If
the model gets a 4-minute-old tree it can see that and either re-read live or
say "as of 4 minutes ago". Worst case it's honest instead of wrong.

## How it's built

### 1. Engine — capture any window, not just foreground

`capture_foreground_window_tree()` is already generic apart from one line:

```rust
let hwnd = unsafe { GetForegroundWindow() };   // ← the only foreground-specific part
```

Split it:

- `capture_window_tree_by_hwnd(hwnd, max_depth)` — the existing body, unchanged
- `capture_foreground_window_tree()` — calls the above with `GetForegroundWindow()`
- `find_window_by_name(name)` — `EnumWindows` + `GetWindowTextW`, case-insensitive
  substring match on visible top-level windows
- `capture_window_tree_by_name(name, max_depth)` — find, then capture

Same walker, same filters, same output shape. **Reason:** the tools already
parse `{attributes, children}` and the pruning is tuned — reusing it means no
new junk problem and no second UIA engine in the read path.

### 2. Engine — accept requests

Small HTTP server (axum), new file `http.rs`:

```
POST /capture   { "window": "PowerShell", "maxDepth": 500 }
  200 -> { windowName, appName, tree, capturedAt }
  404 -> no visible window matched
```

Port **3041** (agent is 3040), override with `ROUTELIO_ENGINE_PORT`.

**Why HTTP and not a request row in SQLite:** a DB-polled request waits up to
2s for the next engine tick, plus the agent polling for the result — 2–4s. For
a question that literally means "right now", that's too slow. HTTP is
~100–300ms.

### 3. Agent — use it

`get_screen_context` gains:

- `live?: boolean` — capture fresh instead of reading the DB
- Age shown on every response, e.g. `captured 3 minutes ago` / `just now`
- If a live capture fails, fall back to the DB **and say the data is old**

## Measured cost (18 Aug 2026, real windows)

| Window | Live capture |
|---|---|
| Notepad | 0.25s |
| Settings | 0.43s |
| Chrome (Ed Discussion) | 1.04s |
| Claude | 1.44s |
| Adobe Acrobat (PDF) | 3.20s |
| VS Code | 5.15s |

**The fast ones are the ones that matter.** Content that changes on its own —
terminals, chats, inboxes — lives in simple windows. VS Code is the outlier at
5s, but "what's in VS Code *right now*" is rarely a time-critical question, and
that path is opt-in. Default behaviour (stored read) is unchanged and instant.

## Bonus: this also fixed the wrong-window bug

`find_window_by_name` prefers the **shortest** matching title, so a window
actually called "Claude" beats "Review claude.md — routelio — Visual Studio
Code". Verified live:

```
ask 'Claude'  -> claude  | Claude              (was: Code | Review claude.md…)
ask 'Notepad' -> Notepad | *purple elephant - Notepad
ask 'Chrome'  -> chrome  | (3) FIT3161… - Google Chrome
```

That was Tier 0 item 3, fixed for free on the live path.

## What could go wrong

| Risk | Handling |
|---|---|
| Sparse tree on virtualized apps (File Explorer) — this killed the earlier attempt | That attempt used terminator's engine from Node. This uses *our* walker. Retest; if a live tree comes back much thinner than the stored one, keep the stored one and report the age |
| Engine not running | Live read fails → fall back to DB + age warning |
| Model never sets `live` | It still sees the age, so it degrades to honest instead of wrong |
| Slow capture on a huge window (VS Code ≈ 141k chars) | `maxDepth` already caps it; existing char caps still apply |

## How to verify — ✅ passed

Re-run Test 2 from `docs/design/vision-layer.md` Part 4:

1. PowerShell running `while($true){ Get-Date -Format "HH:mm:ss"; Start-Sleep 1 }`
2. Focus VS Code, wait 3 minutes, don't touch the terminal
3. Ask **"what time is the powershell terminal showing right now?"**

**Pass:** reports the current time (within a few seconds).
**Fail:** reports the time from 3 minutes ago.

**Result (Sept 2026): pass.** Tests 0, 1 and 3 did not regress.

Also re-check nothing regressed — Tests 0, 1 and 3 should still pass.

## Not in this change

- Multi-window continuous capture (expensive; may come with the watch loop)
- Activate-before-read (steals focus — fine for actions, not for reads)
- ~~Deleting `includeOcr`~~ — done separately; the dead parameter is gone
