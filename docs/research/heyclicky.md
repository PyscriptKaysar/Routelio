# HeyClicky — competitor notes

**Researched:** 6 Sept 2026. The closest thing to us that exists and is shipping.
Raw source: an AI-chat research dump, condensed here.

## What it is

A Mac-native AI assistant by Farza Majeed (previously Buildspace), YC-backed,
solo founder, reportedly $10M+ raised. It sits next to your cursor, sees your
screen, and answers voice commands. Hold Ctrl+Option, speak, and it reads your
active app and answers — and it can **draw on your screen** to show you what to
click. It also spawns background "Clicky Agents" for multi-step work, and does
system-wide dictation.

**Mac only.** Windows is a waitlist.

## How it's built

```
Swift menu-bar app ─ ScreenCaptureKit (screen) + mic
      ↓
audio  → AssemblyAI (fast STT)
screen → Cloudflare Worker proxy → Claude / GPT-Realtime (reasoning + coordinates)
      ↓
text → ElevenLabs (voice out)
      ↓
transparent macOS overlay draws a halo where you should click
```

Native Swift rather than Electron — he needed low-level OS permissions,
multi-monitor handling, and transparent overlays over other apps. A Cloudflare
Worker proxy hides the API keys instead of real backend infrastructure. He glued
together existing best-in-class services rather than building models. Initial
prototype: ~3 weeks, open-sourced, went viral off a 2-minute demo.

## How the pricing survives the token bills

| Tier | Price | What you get |
|---|---|---|
| Free | — | 25 talk + 25 agent messages/month |
| Pro | $20/mo | **Unlimited** talk + dictation, **150** agent messages |
| Max | $100/mo | Unlimited talk, 1,000 agent messages |

The split is the whole trick. **Talk** = on-screen Q&A and basic controls ("open
Chrome", "where's the colour grader in Resolve") — one screenshot, one cheap
call, unlimited. **Agent** = autonomous multi-step background work, billed per
turn, capped. The cap is a financial firewall around the expensive path.

The rest of the cost control:

- **Triggered capture, never continuous.** One screenshot at the moment you press
  the hotkey. Nothing streams.
- **Aggressive context clearing.** Old screenshots are dropped immediately —
  it cares about *now*, so the payload stays tiny.
- **Screenshots compressed, greyscaled and downscaled** before they leave the Mac.
- **Prompt caching** for the repeated system context (up to ~90% off those tokens).
- **Intent routing** — a cheap classifier handles "open Chrome"; the expensive
  model only gets hard questions.
- **VC subsidy.** Heavy users lose them money on purpose right now.

## What this means for us

**Where they're ahead:**

- **The overlay.** Drawing a halo on the thing you should click is a better
  answer than describing it in words. This is their best idea.
- **Cost discipline as a product design.** The talk/agent split is smart — it
  makes the cheap path feel unlimited and prices the expensive path honestly.
  Worth copying directly.
- **Distribution.** Solo founder, 3 weeks, viral demo, YC. The demo did the work.

**Where we're differently positioned — not worse:**

- **They're Mac, we're Windows.** Windows is where the business workflows are,
  and their Windows entry is a waitlist. That's our window.
- **They read pixels, we read the accessibility tree.** They send a compressed
  screenshot to a vision model and get *estimated* coordinates back. We already
  have exact element bounds from UIA, for free, locally. So if we draw a halo it
  lands exactly on the button, costs nothing, and doesn't need pixels to leave
  the machine. Their overlay is the more impressive engineering; ours would be
  the more accurate one.
- **Privacy.** Their screen goes to Cloudflare then to Anthropic/OpenAI. Ours
  mostly doesn't leave the machine. That's a real pitch to a business.
- **They're a personal assistant, we're aiming at business workflows** — custom
  and legacy internal apps, Shadow Mode, repeatable skills. Different wedge.

**Open thought:** an overlay/halo is worth its own plan later. It's a visible,
demo-able feature that plays to the exact thing our architecture is already good
at, and it makes "it can see your screen" obvious in one screenshot.
