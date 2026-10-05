> **Why this file is here:** it's a plan from a different project (a game),
> kept as the **format reference** for how we write plans — status header, why
> this first, steps with 🟡 checkpoints, "done when", "not in this plan", open
> questions. Nothing in it is about Routelio. See [`../plans/README.md`](../plans/README.md).

# Plan 01 — Character Lab

> **Goal:** build our hero in 3D, give him a full set of animations, and test them in a dedicated "lab" page until he feels right. Every later plan (menu, episodes) reuses him as-is.

**Status:** done — all 6 steps finished and all 3 checkpoints signed off (13 Sep 2026) · **Depends on:** nothing · **Unlocks:** every episode plan

Context: the game is now **3D** (decided 12 Sep 2026), built with React Three Fiber inside the existing Next.js app. Game design is `docs/concept-v2.md`.

---

## Why this first

- The comedy lives in him. *"Why would a café put out a slow Wi-Fi on purpose?"* only lands if his face and body sell the confident-but-wrong logic.
- Every episode needs the same moves: talk, look at his phone, panic, deflate. Build them once, properly, and episodes just call them.
- This is also where 3D proves itself. If he looks and moves well here, the rest is scenery.

---

## The character

**Working name:** "the hero" (codename `hero` in code). The real name is still TBD.

**Who he is (from concept v2):** a young guy juggling uni and a part-time job. Overconfident, clumsy, taps everything. He lost the rent money last month. He isn't stupid: he *reasons*, just badly.

### Look

Chunky, bright, toon-shaded. Built from simple shapes so we can edit him in code, with no artist or Blender needed.

| Part | Design | Why |
|---|---|---|
| **Head** | Big, slightly squashed sphere, about 45% of his height. Warm brown skin (Malaysian setting). | Big head = readable expressions from far away |
| **Hair** | Messy dark tuft plus **one stubborn cowlick** that springs around when he moves | Free secondary-motion comedy |
| **Eyes** | Large white ovals, black pupils, **eyelids** (half-closed = smug) | Eyelids do most of the "confident" acting |
| **Brows** | Thick dark bars that tilt and lift | The cheapest, strongest acting tool |
| **Mouth** | A few flat shapes swapped per expression (smile, flat, O, grimace, grin) | Also used for talking |
| **Body** | **Oversized faded-teal hoodie** (rounded box), hood bunched behind his neck, two drawstrings that swing | His identity. Drawstrings flail when he panics |
| **Arms** | Soft noodle arms coming out of the sleeves, mitten hands (no fingers) | Cartoon standard, cheap, reads well |
| **Legs** | Short stubby legs, charcoal joggers, **oversized white sneakers** with a red stripe | Big shoes make walking funny |
| **Phone** | Always in his right hand. The screen glows and lights his face from below when he looks down | His signature. The whole game is about his phone |

**Silhouette test:** as a solid black shape he should still read as *him*: tuft, big head, baggy hoodie, big shoes. He must not look like any existing mascot (Dumb Ways to Die beans, Fall Guys, Among Us). We check this at checkpoint 1.

**How he moves: confident vs deflated.** Confident him has his chest out, chin up and a springy step. When it goes wrong he instantly **squashes down**. That contrast is the core of the comedy.

### Look of the world (lab only)

- Toon shading plus a thin dark outline, so everything looks chunky and cartoon-like.
- Bright saturated colours, soft sky-blue background, a soft shadow under him.
- Stage: a plain round floor. Real rooms come in later plans.

---

## What he can do (the moveset)

Each move maps to a moment the episodes actually need.

| Move | What it looks like | Used when |
|---|---|---|
| `idle` | Breathing bob, blinks, cowlick sways, glances at his phone now and then | Always, underneath everything else |
| `talk` | Mouth flaps and head bobs while a speech bubble types out his line | Every line he says |
| `readPhone` | Looks down, phone glow lights his face, thumb taps | Something arrives, or your text lands |
| `smug` | Chin up, half-closed eyes, one brow up, slow nod | *"That's just logic."* |
| `excited` | Bounces on the spot, taps the phone fast | *"FREE WIFI (FASTER)!"* |
| `confused` | Head tilt, pupils wander, a "?" pops up | Vague answers: *"careful of WHAT?"* |
| `shocked` | Freezes, eyes pop, body stretches upward, holds | The moment he realises |
| `panic` | Shakes, arms flail, sweat drops, drawstrings go wild | The scam lands |
| `deflate` | Squashes down, sheepish, hand behind his head | After the consequence |
| `celebrate` | Little hop plus fist pump | You saved him |
| `walkTo(x, z)` | Springy waddle, turns to face where he's going, stops with a little wobble | Moving around a scene |

**Rules:**
- **Moves layer.** An emote plays on top of `idle`, and `talk` can play during `smug` or `panic`. He never freezes stiff between moves.
- **Movement is scripted, not WASD.** The player is his flatmate texting him, not someone standing in the scene. So episodes tell him where to walk (`walkTo` the counter, the door). If we later want a moment where you control him, that's its own plan.
- **Animation is done in code:** springs, squash-and-stretch, easing, no pre-made animation files. That keeps him editable and matches the chunky style. If we ever want a Blender model instead, he sits behind one component so we can swap him out.

---

## The lab page (`/lab`)

A dev page just for testing characters. It stays in the project and gets reused for any other 3D characters later: side characters in scenes, or the rival scammer if the finale showdown puts him in 3D.

- The hero on the stage, with the camera slowly orbiting or draggable.
- **A button for every move** in the table above.
- **Click the floor** → he walks there.
- **Type a line** → he says it (bubble + mouth flap + chosen emotion).
- **A tweak panel** (sliders) for colours, sizes and animation speeds, so feedback like "bouncier" or "bigger head" is quick to try.
- **Camera presets:** "sitcom camera" (the fixed angle episodes will use) vs free orbit.
- **FPS counter.**

---

## Tech

| What | Choice |
|---|---|
| 3D | `three` + `@react-three/fiber` 9 + `@react-three/drei` 10. Checked: they work with our React 19.2 / Next 16 |
| Tweak panel | `leva` (dev-only slider panel from the same people who make R3F) |
| Styling | Tailwind (already installed) for the lab's buttons |
| Removed | `phaser`: not needed now that we're 3D |

Next 16 has breaking changes (see `app/web/AGENTS.md`), so read its bundled docs before writing the route. The 3D canvas has to render client-side only.

**Code layout** (inside `app/web/src/`):

```
app/lab/page.tsx              the Character Lab route
game/characters/hero/
  Hero.tsx                    assembles him from parts
  parts/                      Head, Face, Hoodie, Arms, Legs, Phone
  useHeroAnimator.ts          decides which move is playing and blends them
  moves.ts                    each move's timings and poses, in one readable place
game/animation/               shared helpers: springs, squash/stretch, wobble
game/stage/                   lighting, toon material, outlines, floor
```

The hero's interface for later plans stays small:
`<Hero move="panic" say={{ id: 1, text: "I've been ROBBED" }} onLineEnd={next} walkTo={[2, 0, 1]} />`
(`say` carries an `id` so the same text can be said twice; `walkTo` arrives in step 5.)

---

## Steps and checkpoints

I stop at each **checkpoint**, show you screenshots, and you open `/lab` and tell me what feels off. We don't move on until you're happy.

1. **Setup:** install the 3D libraries, remove Phaser, create `/lab` with the stage, lighting, toon look and FPS counter.
2. **Build him (standing still):** all parts, colours, phone.
   - 🟡 **Checkpoint 1: the design.** Front, side, back and silhouette screenshots. Is this our guy?
3. **Bring him to life:** `idle`, then the face system (eyes, lids, brows, mouth) and the emotes `smug`, `excited`, `confused`, `shocked`, `panic`, `deflate`, `celebrate`, `readPhone`.
   - 🟡 **Checkpoint 2: acting.** Is he funny? Does each emote read without any text?
4. **Talk:** speech bubble + mouth flap + head bob, with emotion.
5. **Walk:** `walkTo` with the waddle, turning and the stop-wobble. Click-to-walk in the lab.
   - 🟡 **Checkpoint 3: movement.** Does the walk look good? Do moves blend without snapping?
6. **Wrap up:** check performance on a laptop and a phone browser, tidy up the code, write a short usage note so episode plans know how to use him.

**My own testing at each step:** type-check, lint and build must pass, plus I load the page and screenshot each move to check it myself before I show you. What "feels right" is your call.

---

## Done when

- [x] He passes the silhouette test and you've signed off the design
- [x] All 11 moves work, layer on top of idle, and blend without snapping
- [x] Every emote reads clearly with no text on screen
- [x] `walkTo` works from any point to any point on the stage
- [x] Holds ~60 FPS on a normal laptop and stays smooth in a phone browser
- [x] Usage note written (`app/web/src/game/characters/hero/README.md`), and `/lab` stays in the project as the testing tool

## Not in this plan

Rooms and environments · the phone/guardian-app UI · the rival scammer · menu · episodes · backend and AI · sound. Each is its own plan later.

## Open questions

1. His name. Doesn't block anything; `hero` in code until then.
2. Hoodie colour and skin tone are my first pass. Change anything at checkpoint 1.
