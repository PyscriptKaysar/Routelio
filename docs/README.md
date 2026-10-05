# docs

Everything that isn't a plan and isn't a base-level project file.

| Folder / file | What's in it |
|---|---|
| [`architecture.md`](architecture.md) | How the system fits together **today** — processes, tools, database, design decisions, build gotchas. The one to read before touching code |
| [`design/`](design/) | Why a layer exists and what it must do. Thinking, not steps: [`vision-layer.md`](design/vision-layer.md) (the eyes, the "when does it speak" problem, build order), [`memory-layer.md`](design/memory-layer.md) (what it remembers, what it must forget, and the measured economics) and [`vision-examples.md`](design/vision-examples.md) (four worked user scenarios with honest gap tables) |
| [`research/`](research/) | Competitors and outside ideas — [`heyclicky.md`](research/heyclicky.md) |
| [`archive/`](archive/) | Three files kept for facts recorded nowhere else — **not** for how things work today. `understanding.md` (Jan 2026 dev log; holds the VAD/audio investigation), `capture-notes.md` (how Screenpipe audio capture worked + why Windows OCR output is unusable), `smoke-test-output.md` (action-layer smoke-test transcript) |
| [`reference-plan-example.md`](reference-plan-example.md) | A plan from another project, kept as the format reference for [`../plans/`](../plans/) |

**Not here:** what we're building right now ([`../TASK.md`](../TASK.md)), the
overall plan ([`../PLANNING.md`](../PLANNING.md)), the product itself
([`../README.md`](../README.md)), and the individual work plans
([`../plans/`](../plans/)).
