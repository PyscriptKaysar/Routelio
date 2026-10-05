# Vision Layer — Routelio

> **Spec source:** `README.md`. That file says what the product must become.
> This file says what the **vision layer** must deliver to make it real.
>
> **Status:** Part 1 (purpose, what it must see, modes) · Part 2 (when it speaks) ·
> Part 3 (build order).
> Worked examples live in `docs/design/vision-examples.md` — 4 scenarios.
> **Next up:** design doc for whatever lands at #1.
>
> Old notes are kept below the divider — still useful, don't delete.

---

# PART 1 — What the vision layer is for

## 1. In one line

The vision layer is Routelio's **eyes**: understand what's on the user's screen
well enough that the rest of the product can do its job.

Not "take a screenshot." It means knowing **what** is on screen, **what it
means**, and **what can be done with it**.

## 2. The four jobs

The vision layer serves four different jobs. They are **not the same job**:

| Job | Example | What it needs |
|---|---|---|
| **Answer** | "what does this error mean?" | Fresh + correct read of right now |
| **Act** | "click Save" | Element names, roles, exact locations |
| **Teach** | "you look stuck — want a hand?" | Watch over time, notice change |
| **Remember** | "what was I doing yesterday?" | Steady capture into memory |

Why this matters: **Act** needs structure. **Teach** needs continuity.
**Answer** needs freshness. **Remember** needs breadth.
One capture loop cannot do all four well. The layer has to be designed for
all four on purpose — not grown by accident around whichever one came first.

## 3. What it must be able to see

Taken from README "Our Customers targets":

| Content on screen | Who needs it | Accessibility tree sees it? |
|---|---|---|
| App UI — buttons, menus, fields, text | everyone | ✅ yes, well |
| Custom / legacy business apps | Businesses (Problem C) | ✅ usually yes |
| Code editors, terminals | Developers | ✅ mostly |
| Web pages | everyone | ⚠️ partly, varies |
| PDFs open in a viewer | Students, Self-learners | ❌ little or none |
| Slides, diagrams, charts | Students, Professionals | ❌ no |
| Video / lectures | Students (Notes companion) | ❌ nothing at all |
| Images, screenshots, design canvas | everyone | ❌ no |

**The top half is structure. The bottom half is pixels.**

This is the core fact of the vision layer: the accessibility tree covers the
work use-cases (business apps, dev tools) and is **blind** to the study
use-cases (video, PDFs, slides, diagrams). README wants both.

## 4. The three routes (how it sees)

| Route | Good at | Weak at | Cost | Privacy |
|---|---|---|---|---|
| **1. Accessibility tree (UIA)** | Structure, exact elements, actionable, instant | Blind to pixels | free | fully local |
| **2. Vision model (screenshot)** | Anything visual — video, diagrams, layout, "how does this look" | Slow, costs money, no element handles | $$ | pixels leave machine |
| **3. OCR (local)** | Dense text off pixels — PDFs, scans, subtitles | No structure, no meaning, no actions | free | fully local |

They are **not better/worse versions of each other** — they answer different
questions. Route 1 tells you *what a thing is*. Route 3 tells you *what it
says*. Route 2 tells you *what it looks like and means*.

**Rule:** default to Route 1. Escalate when the answer isn't in the tree.
The LLM decides when to escalate — we don't hardcode it.

## 5. How the modes use vision

From README section D ("Work With Me" modes) — each mode demands something
different from the eyes:

| Mode | What vision must do | Hardest part |
|---|---|---|
| **Coach** — guides you, you do the work | Watch continuously, spot when you're stuck, speak up first | Proactive. Must decide *when to talk* |
| **Co-Pilot** — it does chunks, you approve | See before + after each chunk, show the diff | Before/after comparison |
| **Autopilot** — it works, you do something else | Verify every single action landed, without you watching | Self-checking with nobody supervising |

And from README section I (Learning Support):

| Feature | What vision must do |
|---|---|
| **Notes companion** — watches a lecture with you | Read video frames over time → pixels only (Route 2/3) |
| **Active recall** — quizzes you after | Remember what was actually on screen, not just that an app was open |

**The demanding one is Coach Mode.** Answering a question is reactive — the
user asks, we look. Coaching is proactive: we must be watching *before*
anything is asked, notice something changed, and judge whether it's worth
speaking. That's a different shape of system, not a bigger version of the
current one.

## 6. What "good" means (how we judge the vision layer)

| Test | Target |
|---|---|
| **Fresh** | Never present old screen state as current |
| **Honest** | If it can't see something, say so — never guess and sound confident |
| **Complete** | Reads what's actually there, not a truncated slice |
| **Actionable** | What it sees, the action layer can target |
| **Cheap** | Runs all day without burning money |
| **Private** | Local by default; pixels leave the machine only when needed and only with the user knowing |

**Honest** is the one that matters most for Coach Mode. A tutor who is
confidently wrong loses the user for good.

## 7. Open decisions (to discuss before Part 2)

- [ ] **Which wedge leads — teaching or business automation?** Teaching needs
      Routes 2/3 early (video, PDFs). Business automation runs mostly on
      Route 1. This changes the build order.
- [ ] **README section B lists OCR as tier 2 and vision model as "fallback".**
      Should those be swapped? Understanding a diagram needs meaning, not text
      extraction. Vision models are much cheaper now than when that was written.
- [ ] **Does Coach Mode's "always watching" belong to the vision layer or its
      own layer?** It's the biggest single gap and it doesn't fit neatly in
      "eyes."

---

# PART 2 — When does it speak?

## Why this is the hard part

An AI that watches all day and comments on everything is **unbearable**.
That's Clippy — *"It looks like you're writing a letter!"* Clippy didn't fail
for being stupid. It failed because it **interrupted without earning it**.

And users don't complain when this goes wrong. They just switch it off.
That's the death condition for this product.

**This is harder than the vision tech.** Reading a screen is engineering with
known answers. Knowing when to speak is judgement, and nobody has solved it
well — which is exactly why being good at it is worth something.

## The rules

**1. Never interrupt flow.**
Typing steadily = working. Stay silent. Only ever speak into a gap.

**2. Offer once, then drop it.**
If the user ignores an offer, never raise that same thing again. One offer per
thing, ever.

**3. Back off when ignored.**
Ignored or brushed off → get quieter for a while.
Engaged → allowed to be slightly more forward.
Learn the person's tolerance instead of using a fixed setting.

**4. The bar to speak:**

> **confidence × value ÷ cost of interrupting**

Frozen on a red error = cheap to interrupt → speak.
Mid-sentence, typing fast = expensive → stay quiet even if you're sure.

**5. Mode sets the baseline.**
Coach talks more. Co-Pilot waits to be asked. Autopilot doesn't chat.
The user picks their tolerance up front (README section D).

**6. Weak signals don't earn a voice.**
"Stopped typing for 40 seconds" could be stuck, reading, thinking, or gone for
coffee. Weak signal → low-key at most, never a full interruption.

## Silent but visible

Instead of talking, it can show a **small quiet indicator** — "I noticed
something" — that the user taps only if they want it.

This turns an **interruption** into **availability**, and makes being wrong
almost free. README section E already leans this way:
*"Pings you only when the task is done or needs a decision."*

Probably the default behaviour, with actual talking reserved for when it's
confident *and* the moment is cheap.

## Where this belongs

Writing this out answers open question 3 in Part 1.

**Watching and deciding-to-speak are one system, and it is NOT the vision
layer.** The eyes see. Something else decides whether what was seen is worth
saying, and when. Mixing them makes the eyes responsible for judgement,
which is wrong.

Working name: **the Attention layer** — sits on top of vision, below
conversation. To be planned separately.

---

# PART 3 — Build order

## How this was decided

Every scenario in `vision-examples.md` ends with an honest ❌/⚠️/✅ table.
Tallying which gaps block which scenarios:

| Gap | Scenarios blocked |
|---|---|
| **Watch loop** — notice without being asked | **all 4** |
| Before/after comparison | 3 |
| Action reliability | 2 |
| Summaries over time | 2 |
| OCR (business documents) | 1 — but Yusuf can't work without it |
| Vision model (video, diagrams) | 1 — Maya can't work without it |
| Audio | 1 — Maya's best moment needs it |
| Input capture (shadow mode) | 1 |

Ranked on three things: **how many scenarios it unlocks**, **what it costs**,
and **what has to exist first**.

One rule sits above all of it: **correctness before capability.** A confidently
wrong answer is worse than no answer (Part 1, section 6). So bugs that make us
*sound sure and be wrong* get fixed before anything new gets built.

---

## Tier 0 — Fix what's broken ✅ DONE (verified Sept 2026)

> **Revised 17 Aug 2026 after live testing — see Part 4.**
> This tier originally had three items. Testing disproved two of them.
> Only one real bug survived.

**1. Freshness — stop presenting old screen state as current** ✅ fixed — see `plans/02-live-read.md`
The engine only captures the *foreground* window, and `get_screen_context`
takes the newest row matching a window name with **no time limit**. Since you
have to focus Routelio in order to ask it anything, **the window you're asking
about is never the focused one** — so this path isn't an edge case, it's the
only path.

Proven in testing: it reported a live terminal clock as **10:21:27** when the
real time was ~10:24. Three minutes stale, stated as "right now", no hedge.

Fix: know the age, and say it, instead of asserting.

**2. Delete the dead `includeOcr` parameter** ✅ done
Still offered to the model, still queries a permanently empty table. Costs a
tool call, returns nothing. Two-minute deletion.

**3. Wrong-window ranking** ✅ fixed for free on the live path (shortest-title match)
`WHERE window_name LIKE '%filter%'` matches app names inside *other* windows'
titles — e.g. "Claude" matches a VS Code tab showing `claude.md`. Reproducible
against stored data, but **it did not fire in live testing**, because it needs
the impostor window to have been captured more recently than the real one.
Worth a cheap fix while we're in the file. Not worth its own task.

> **Why first:** it's the cheapest work in the plan, and it fixes *being
> confidently wrong* — which Part 1 says is what kills a coach.

---

## Tier 1 — The foundation *(weeks)*

**4. Change detection — "what's different from a moment ago"**
The shared primitive underneath two separate needs: noticing something worth
speaking about, and checking an action actually landed. Build once, both get it.

**5. The watch loop — continuous awareness**
Today the agent only looks when asked. This is the gap between a chatbot with
screen access and something that sits next to you. Blocks **all four**
scenarios.

Pairs with the **Attention layer** (Part 2) — the watch loop notices, the
Attention layer decides whether it's worth saying. Own plan, own file.

> **Why here:** nothing else changes the product this much. Everything
> proactive is downstream of it.

---

## Tier 2 — Pick a wedge *(gated on a decision)*

**These two paths are mutually exclusive for now.** Both are real, neither is
wrong, but doing both at once means doing neither well.

### Path A — Businesses *(Yusuf)*

| # | What | Size |
|---|---|---|
| 6a | **OCR** — Windows OCR via terminator (already a dependency; no Python sidecar) | days |
| 7a | **Action reliability** — verify after acting, handle disabled/missing elements *(action layer)* | weeks |
| 8a | **Input capture** — record clicks/keystrokes for Shadow Mode *(action layer)* | weeks |

Our strongest technical position: crusty internal Windows apps are the *best*
case for the accessibility tree and the *worst* case for pixel-based
competitors. Also where the money is.

### Path B — Students & self-learners *(Maya, Dan)*

| # | What | Size |
|---|---|---|
| 6b | **Vision model route** — screenshot → vision model for video, slides, diagrams | 1–2 weeks |
| 7b | **Audio** — capture + transcription. Maya's best moment is *spoken* | month+ |
| 8b | **Summaries over time** — recording isn't remembering (Priya) | weeks |

The empty market. Nobody is doing coach-mode learning. But it needs the most
new machinery, and audio is a whole separate stack.

> **Note:** Dan (self-learner, coding) needs almost none of Path B — his screen
> is terminal + editor + tabs, all structure. He's reachable on Tier 0 + Tier 1
> alone. **He may be the real first user.**

---

## Tier 3 — Later

- Summaries over time (if we took Path A)
- Skill library / saved workflows
- Project zones (separate Study vs Work memory)
- Local embeddings — makes "your screen never leaves your machine" actually true

---

## Not in this plan

| Thing | Why not |
|---|---|
| Self-hosted grounding models (OmniParser/YOLO) | Now last on ScreenSpot Pro (39.6% vs 87.9%). Solves a 2025 problem. Where UIA works it's ~30x faster and exact |
| Hosting GPUs for users | Kills the privacy pitch, costs more than any consumer price supports, and doesn't beat just calling a vision model |
| RapidOCR / Python sidecar | Windows OCR is already in terminator. Deleting a sidecar helps the easy-setup story |

---

## Where we actually are (Sept 2026)

**Tier 0 is done** — all three items shipped and verified.

**Tier 1 is next and needs no decision.** Change detection and the watch loop
are the same work whichever customer we pick.

**The wedge decision only blocks Tier 2.** See `TASK.md`.

---

# PART 4 — What we actually tested (17 Aug 2026)

Four suspected bugs, tested live: engine running, agent running, questions
asked through the normal chat. **Three of four predictions were wrong.**

| # | Test | Predicted | Result |
|---|---|---|---|
| 0 | Notepad control — "what does notepad say?" | pass | ✅ pass — "purple elephant" |
| 1 | "what's in Claude?" (with `claude.md` open in VS Code) | **fail** — wrong window | ✅ **pass** — named the real Claude app |
| 2 | "what time is the powershell terminal showing?" after 3 min unfocused | **fail** — stale | ❌ **failed** — said 10:21:27, actual ~10:24 |
| 3 | "what file am I on?" in a long file | probably fine | ✅ pass — named `docs/design/vision-layer.md` |

## What this changed

**Only one bug is real: staleness.** It's clean, repeatable, and it lies
confidently — the worst combination. Everything else in Tier 0 got cut or
downgraded.

**Context pollution is a test artifact**, as the old notes said. Test 3 named
the file correctly with a long document open. The "salient header" idea was
dropped.

**The wrong-window bug is latent, not everyday.** It reproduces against stored
data but needs an impostor window captured more recently than the real one —
which didn't happen in live use.

## Lessons for how we work

**A query being wrong ≠ the product being wrong.** The staleness and
wrong-window bugs were both proven by running the tool's SQL directly. Only
one of them survived contact with the real system — the LLM, the pre-attached
screen summary, and normal usage patterns absorbed the other.

**So: reproduce at the SQL level to find candidates, then test live before
believing any of it.** Two of the three "bugs" found by inspection weren't
bugs in practice.

**And the founder's testing was right.** "It works fine" held up on 3 of 4.
The one failure was in a case ordinary use doesn't produce — content changing
in a window while it sits unfocused.

---

# Reference — limitations, reverts, and where this is going

> The pipeline, components and design-decision notes that used to sit here moved
> to [`../architecture.md`](../architecture.md), which describes the system as it
> actually runs. What's kept below is the part that's hard-won and specific to
> the eyes: what doesn't work, what we already tried and reverted, and the shape
> we're aiming at.

## Known limitations (learned the hard way)

| Problem | What happens | Status / fix |
|---|---|---|
| **Staleness** | Engine captures only the *foreground* window; asking about one you just tabbed away from can be ~2s stale (retry works). | **Fixed** (Aug 2026) by live read on demand — `plans/02-live-read.md`. |
| **Context pollution** | A text-heavy window (open doc, chat panel) makes the model answer from the dominant *text* instead of the structural fact — "what file am I on?" reads the file's *content* instead of naming the tab. | Real fix = OCR/screenshot escalation (deferred). Largely a **test artifact** when our own docs / an AI dev-chat are on screen. |
| **Virtualization** | File Explorer (& similar XAML apps) expose a sparse tree until activated. | Action layer's activate-before-act realizes them. |
| **Huge trees** | VS Code ≈ 370k tokens > context; can only be capped/scoped. | Caps handle it; deeper `find_on_screen` scoping later. |

### Tried and reverted (don't re-attempt as-is)
- **Live capture-on-demand** via Terminator `getWindowTreeResultAsync` (background reads) —
  made virtualized apps *worse* (fresh-but-sparse beat by the DB's realized tree).
- **"Don't read the Routelio host window" filter** — didn't fix pollution (target window was
  itself polluted by an open doc / chat panel).
- **A "GROUNDING" system-prompt block** — prompting can't fix a data-level (pollution) problem.

## What we're NOT doing yet (deferred)
| Feature | Why not now |
|---|---|
| **OCR route** | Read text not in the UIA tree / cross-check. Engine code exists but disabled; needs the RapidOCR server + a tool. (Terminator also exposes `includeOcr`.) |
| **Screenshot / vision route** | For genuinely visual content (charts, images, **video**, canvas) and spatial questions. Needs a vision-enabled model + a `get_screenshot` tool. |
| **`find_on_screen`** | Search the tree for a specific element → return just it + location. **Subsumed by the action layer** (Terminator locators already do find→act). |
| **Chunked / summarize-on-read** | For reading a document that itself exceeds the context window. |

## The target design: adaptive escalation
The endgame is a **tiered, LLM-driven** perception layer:
1. **UIA tree** (default) — cheap, structured, private.
2. **OCR** — when the answer isn't in the tree, or as a cross-check.
3. **Screenshot / vision** — when content is inherently visual/spatial, or UIA+OCR are ambiguous.

Crucially, **the LLM decides when to escalate** ("this read is ambiguous → take a screenshot").
That's what actually fixes cases like "what file am I on?" — a screenshot reads the active
tab visually, bypassing the text pollution.

## Correlation with the Action Layer
- **Same UIA tree** the vision layer reads is what the action layer targets.
- **Same SDK** — `@mediar-ai/terminator` (used by the action tools; also does screenshots/OCR/
  vision for the future routes).
- **`find_on_screen` lives in the action layer** — "find an element" is the first step of any
  click; Terminator locators already provide it.
- **The action layer HELPS the vision layer**: activating a window before acting **refreshes
  + realizes** it, sidestepping both staleness and virtualization.

## Verification (how to test the vision layer)
- `npm run tauri dev` → start engine (Hub → watch) → Start Agent → LLM Test / Pi Agent panel.
- Ask on a **neutral** app (plain Notepad, a webpage): "what am I looking at?", "read what's in
  Notepad", "what windows are open?" → should read cleanly.
- Note: testing with our own docs (`claude.md`) or an AI dev-chat on screen self-inflicts
  context pollution — use neutral apps to gauge the real baseline.
