# Routelio

A desktop AI assistant for Windows that sees your screen, remembers what you worked on, and acts inside your apps.

![Asking Routelio for the key topics of a reading](docs/media/demo-screen.gif)
![Routelio opening Notepad and typing in a new tab (sped up)](docs/media/demo-action.gif)

*Recorded in the developer test panel. The product UI is still in progress.*

**🚧 Work in progress.** What works today:
- Reads any app on screen through the Windows accessibility tree
- Remembers what you worked on, so you can ask "what was I doing?"
- Clicks, types and presses keys in other apps (early, not reliable yet)

The rest of this page is the full vision. Most of it isn't built yet.

---

> **Inspiration:** Google's [Project Mariner](https://deepmind.google/models/project-mariner/)
> and [Project Astra](https://deepmind.google/models/project-astra/).
> This file is the **product** — what Routelio is and who it's for. For how the
> code fits together see [`docs/architecture.md`](docs/architecture.md); for what
> we're building next see [`TASK.md`](TASK.md) and [`PLANNING.md`](PLANNING.md).


# Business IDEA (Companion OS)

A **voice-first “work buddy” AI** that can **see what you see** ( screen/browser ), **do actions** (click/type/run steps), and **teach/guide you** like a smart friend—so you can build, study, and operate faster **without feeling lost or alone**.

**Overall:** A universal “smart teammate” that can jump into any workflow—coding, learning, admin ops, research—and **collaborate like a real person**: it sees, talks, acts, remembers, and improves over time.

# PROBLEMS SOLVED
    
### Problem A — No clear guidance while doing real work

People want to build or learn, but they get stuck on:

- where to start (setup, tools, folders, accounts)
- what to do next (steps, order, best practices)
- debugging + “what does this error mean?”

They need a **teacher-like guide** that works *with them*, not just a chatbot.

*Solution:* They need a **teammate** that sets up the environment, writes the code, **runs it, fixes its own errors automatically**, and then presents the working result for feedback.

### Problem B — Misuse of AI for learning

People overuse AI for answers and end up:

- memorizing without understanding
- missing notes and having to rewatch content

They need an assistant that **supports learning actively** (explains on demand, checks understanding, creates notes/recall prompts), not replaces thinking.

### Problem C — Real business work is still manual + tool-specific

Business owners have workflows in:

- custom apps, legacy software, random internal tools

Most “automation tools” don’t work smoothly there.

They need an assistant that can operate **like a human on the screen**, not only “integrate with popular apps”.

# Our Customers targets

### Individuals

- Students (high school, uni): study support, note + concept understanding
- Self-learners: “teach me while I build”
- Professionals: faster execution, less context switching

### Developers / Builders

- Beginners: setup → build → deploy guidance
- Intermediate devs: debugging + shipping + documentation

### Businesses (SMB → Enterprise)

- Owners/operators who do repetitive workflows on screens
- Teams with custom/internal tools and manual ops
- Sales/admin/finance operations (data entry, reporting, updates)

### Startups

- Small teams who need “a smart teammate” to move faster

# Product Overview

A **multi-mode agent** that talks like a human, sees the UI, takes actions, and works in the background.

### A) Conversation Layer (Voice + Chat)

- **Human-style responses**: Short, natural, pauses, fillers (e.g., "Um, let me try that..."), no robotic "yapping."
- **Intent understanding**: Turns vague requests ("Make this look better") into concrete technical steps.
- **Tone controls**: "Friend mode" (casual), "Teacher mode" (explanatory), "Strict mode" (fast execution).

### B) Vision Layer (Sees what you see)

- **Element Inspection (Primary)**: Reads the OS Accessibility Tree (UI Automation on Windows) to get exact button/field locations and names instantly—100x faster and more accurate than vision.
- **Local OCR (Secondary)**: Runs lightweight text extraction locally (Tesseract/native OS) to capture text from pixels without cloud API costs.
- **Vision LLM (Fallback)**: Uses pixel-based vision models (Qwen3-VL, GPT-4o) only when needed—for visual context like charts, graphs, or apps without accessibility data.
- **Hybrid Strategy**: Combines structured UI data (fast/cheap) with visual understanding (powerful/expensive) based on context.

### C) Action Layer (Does real work)

- **Browser actions**: search, click, fill forms, upload, navigate, etc..
- **Desktop actions**: open apps, type, manage folders, run commands, etc..
- **Task execution**: performs steps end-to-end with user approvals.
- **Shadow Mode (One-Shot Learning)**: Watches you perform a task *once* (recording your clicks and the screen state) and learns the UI pattern to repeat it automatically later.

### D) “Work With Me” Modes (core differentiator)

- **Coach Mode**: guides you step-by-step; you do key parts.
- **Co-Pilot Mode**: it does chunks; you approve; explains only if asked.
- **Autopilot Mode**: it completes tasks while you focus elsewhere.

### E) Background Work (Asynchronous)

- **Mechanism**: **Virtual Display / Headless Browser**.
- **Role**: Creates a "hidden" second monitor or invisible browser window where the agent can click and scroll *without* fighting for control of your real mouse cursor.
- **Notification**: Pings you only when the task is done or needs a decision.

### F) Visual Layer (what you see while it works)

- **Live action feed**: shows every click/type decision.
- **Diff view**: “before vs after” for files, text, configs.
- **Preview surfaces**: shows output (pages, docs, notes) without you setting up extra steps.

### G) Memory (friend-like)

- Remembers:
    - your preferences (style, stack, pace)
    - your projects (folders, goals, constraints)
    - your workflows (“how you usually deploy / study / report”)

### H) Skill Library (repeatable workflows)

- Turn any successful workflow into a reusable “Skill Card”:
    - “Deploy a website”
    - “Set up a database”
    - “Process invoices in [custom app]”
- Skills can be shared inside teams.

### I) Learning Support (without “making you dumb”)

- **Ask-on-demand explanations** (only when you want)
- **Active recall prompts** (quick checks + mini quizzes)
- **Notes companion**: watches/reads along, drafts notes, and lets you edit + ask questions.

### J) Trust & Safety (required for adoption)

- “Preview before execute”
- “Ask permission for sensitive steps” (logins, payments, deletes)
- “Undo/rollback where possible”
- Full audit trail of actions

# Differentiation

- **Feels human** (short, friendly, interactive)
- **Actually acts** (not just chat)
- **Works with custom apps** (screen-based operation)
- **Learning-first** options (Coach mode + recall), not “answer dumping”
- **Transparent + safe** (action feed + approvals + logs)





---

# Where everything else lives

| I want to know… | Read |
|---|---|
| How the code fits together — processes, tools, database, build gotchas | [`docs/architecture.md`](docs/architecture.md) |
| What we're building right now | [`TASK.md`](TASK.md) |
| The overall plan, in four phases | [`PLANNING.md`](PLANNING.md) |
| The tools we build with | [`TECHSTACK.md`](TECHSTACK.md) |
| A specific piece of work, planned before it was built | [`plans/`](plans/) |
| Why a layer exists and what it must do | [`docs/design/`](docs/design/) |
| Competitor research | [`docs/research/`](docs/research/) |
| How to work with me on this | [`claude.md`](claude.md) |

**Stack in one line:** Tauri (Svelte) desktop app + a Rust capture engine reading
the Windows accessibility tree + a Node.js Pi Agent service driving the model and
the desktop. *(The original Electron + React + nut.js prototype was abandoned.)*
