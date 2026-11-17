/**
 * The transcript model: what one turn of work looks like on screen, and how
 * each event from the agent changes it.
 *
 * Reason: kept free of Svelte and of `fetch` so the rules can be unit-tested.
 * Two rules matter most:
 *
 * 1. A step's colour comes from the engine's verdict and nothing else. A
 *    refused click must never render as a tick because the tool call itself
 *    "succeeded".
 * 2. "Verified" is said about one thing only: the RESULT, after it has been
 *    checked against what the user asked for. A step that landed is "done" —
 *    the founder's testing showed seven green "verified" ticks on a sum that
 *    pressed the wrong digits (docs/fable-run.md, feedback 1).
 */

/** Mirrors `UiEvent` in pi-agent-service/src/ui-events.ts. */
export type UiEvent =
  | { type: 'agent_start' | 'agent_end' | 'turn_start' | 'turn_end' }
  | { type: 'assistant_text'; text: string; final: boolean }
  | { type: 'tool_start'; id: string; tool: string; args: Record<string, unknown> }
  | {
      type: 'tool_end';
      id: string;
      tool: string;
      isError: boolean;
      details: Record<string, unknown> | null;
      preview: string;
    }
  | {
      type: 'result_check';
      phase: 'checking' | 'retrying' | 'final';
      verdict?: 'achieved' | 'not_achieved' | 'unclear';
      evidence?: string;
      problem?: string;
    };

/**
 * How a finished step is shown.
 * - done:    delivered and it changed the window (or it was a read)
 * - caution: delivered, but not confirmed — unconfirmed / no change / sent
 * - blocked: deliberately not done — refused
 * - error:   it broke
 */
export type Tone = 'running' | 'done' | 'caution' | 'blocked' | 'error';

/** One element of a sequence: "Two → Display is 12". */
export interface SubStep {
  name: string;
  tone: Tone;
  effect: string;
}

export interface Step {
  kind: 'step';
  id: string;
  tool: string;
  /** True for tools that change something (click, type, key, open). */
  acts: boolean;
  label: string;
  tone: Tone;
  /** Short verdict word shown beside the label, e.g. "no change". */
  verdict: string;
  /** null until known; true when the real keyboard/mouse was used. */
  foreground: boolean | null;
  summary: string;
  changes: string[];
  tookMs: number | null;
  /** For a sequence: each element in order, with what it did. */
  subSteps: SubStep[];
  /** For a sequence that stopped early: the elements never attempted. */
  notAttempted: string[];
}

/**
 * The check of the finished task against what the user asked for.
 * - checking: looking at the window
 * - retrying: it didn't match; the agent was sent back to fix it
 * - verified / mismatch / unclear: the verdict that stands
 */
export type CheckState = 'checking' | 'retrying' | 'verified' | 'mismatch' | 'unclear';

export interface CheckItem {
  kind: 'check';
  id: string;
  state: CheckState;
  /** What the window shows that settles it. */
  evidence: string;
  /** What is wrong, when it doesn't match. */
  problem: string;
  /** This verdict came after the agent was sent back to fix a mismatch. */
  retried: boolean;
}

export interface TextItem {
  kind: 'user' | 'assistant' | 'error';
  id: string;
  text: string;
  /** Assistant text still streaming in. */
  streaming?: boolean;
}

export type Item = TextItem | Step | CheckItem;

const ACTION_TOOLS = new Set(['click_element', 'type_text', 'press_key', 'open_application']);

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function clip(text: string, max = 44): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** What to show while a tool is still running — only its arguments are known. */
export function labelForStart(tool: string, args: Record<string, unknown>): string {
  switch (tool) {
    case 'get_screen_context': {
      const where = str(args.windowFilter);
      if (!where) return 'Looking at the screen';
      return args.live ? `Reading ${clip(where)} live` : `Reading ${clip(where)}`;
    }
    case 'list_windows':
      return 'Checking open windows';
    case 'what_happened':
      return 'Looking through your timeline';
    case 'search_memory':
      return str(args.query) ? `Searching memory for “${clip(str(args.query), 32)}”` : 'Searching memory';
    case 'open_application':
      return `Opening ${clip(str(args.name)) || 'an app'}`;
    case 'click_element': {
      const names = Array.isArray(args.elements) ? args.elements.map(String) : [];
      return names.length > 0 ? `Clicking ${clip(names.join(' · '), 60)}` : 'Clicking';
    }
    case 'type_text':
      return `Typing “${clip(str(args.text), 32)}”`;
    case 'press_key':
      return `Pressing ${str(args.key) || 'a key'}`;
    default:
      return tool.replace(/_/g, ' ');
  }
}

// Reason: a step that landed is "done", not "verified" — see rule 2 above.
const VERDICTS: Record<string, { tone: Tone; verdict: string }> = {
  ok: { tone: 'done', verdict: 'done' },
  unconfirmed: { tone: 'caution', verdict: 'unconfirmed' },
  sent: { tone: 'caution', verdict: 'sent, not checked' },
  no_change: { tone: 'caution', verdict: 'no change' },
  refused: { tone: 'blocked', verdict: 'not done' },
  failed: { tone: 'error', verdict: 'failed' }
};

/** Unknown status → caution, never "done". A verdict this UI has never heard of must not show up as a tick. */
function verdictFor(status: unknown): { tone: Tone; verdict: string } {
  return VERDICTS[str(status)] ?? { tone: 'caution', verdict: str(status) || 'unknown' };
}

function subStepsOf(raw: unknown): SubStep[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((s) => {
    const r = (s ?? {}) as Record<string, unknown>;
    const { tone } = verdictFor(r.status);
    const effect =
      tone === 'blocked' || tone === 'error' ? 'not done' : str(r.effect) || (r.status === 'no_change' ? 'no visible change' : '');
    return { name: str(r.name), tone, effect };
  });
}

/** Fold a finished tool call into its step. */
function finishStep(step: Step, event: Extract<UiEvent, { type: 'tool_end' }>): Step {
  const d = event.details ?? {};

  if (d.kind === 'action') {
    const v = verdictFor(d.status);
    return {
      ...step,
      label: str(d.label) || step.label,
      tone: v.tone,
      verdict: v.verdict,
      foreground: d.foreground === true,
      summary: str(d.summary),
      changes: Array.isArray(d.changes) ? d.changes.map(String) : [],
      tookMs: typeof d.tookMs === 'number' && d.tookMs > 0 ? d.tookMs : null,
      subSteps: subStepsOf(d.steps),
      notAttempted: Array.isArray(d.notAttempted) ? d.notAttempted.map(String) : []
    };
  }

  if (event.isError) {
    return { ...step, tone: 'error', verdict: 'failed', summary: event.preview };
  }

  // A read. Say what was actually read, and how fresh it is.
  let label = step.label;
  let verdict = '';
  if (event.tool === 'get_screen_context' && str(d.windowName)) {
    label = `Read ${clip(str(d.windowName))}`;
    verdict = d.source === 'live' ? 'live' : 'from memory';
  }
  return { ...step, label, tone: 'done', verdict, summary: event.preview };
}

/** The check row's state for an event. */
function checkStateOf(event: Extract<UiEvent, { type: 'result_check' }>): CheckState {
  if (event.phase === 'checking') return 'checking';
  if (event.phase === 'retrying') return 'retrying';
  if (event.verdict === 'achieved') return 'verified';
  if (event.verdict === 'not_achieved') return 'mismatch';
  // Reason: anything else — including a verdict missing altogether — is
  // "couldn't confirm". Never "verified" by default.
  return 'unclear';
}

/** Apply one agent event to the transcript. Returns a new array. */
export function applyEvent(items: Item[], event: UiEvent): Item[] {
  switch (event.type) {
    case 'assistant_text': {
      const last = items[items.length - 1];
      const open = last?.kind === 'assistant' && last.streaming;
      if (!event.text.trim()) {
        // Reason: a message that was only tool calls has no words. Drop the
        // empty bubble rather than leave a blank gap in the transcript.
        return open && event.final ? items.slice(0, -1) : items;
      }
      const next: TextItem = {
        kind: 'assistant',
        id: open ? last.id : `a${items.length}`,
        text: event.text,
        streaming: !event.final
      };
      return open ? [...items.slice(0, -1), next] : [...items, next];
    }

    case 'tool_start': {
      const step: Step = {
        kind: 'step',
        id: event.id,
        tool: event.tool,
        acts: ACTION_TOOLS.has(event.tool),
        label: labelForStart(event.tool, event.args),
        tone: 'running',
        verdict: '',
        foreground: null,
        summary: '',
        changes: [],
        tookMs: null,
        subSteps: [],
        notAttempted: []
      };
      return [...items, step];
    }

    case 'tool_end':
      return items.map((it) => (it.kind === 'step' && it.id === event.id ? finishStep(it, event) : it));

    case 'result_check': {
      const lastCheck = [...items].reverse().find((i): i is CheckItem => i.kind === 'check');
      const item: CheckItem = {
        kind: 'check',
        id: `c${items.length}`,
        state: checkStateOf(event),
        evidence: event.evidence ?? '',
        problem: event.problem ?? '',
        retried: !!lastCheck && (lastCheck.state === 'retrying' || (lastCheck.retried && lastCheck.state === 'checking'))
      };
      // Reason: one row per check that updates in place, so "Checking…" turns
      // into the verdict — unless a retry happened in between, in which case
      // the first verdict stays in the transcript above the redone work.
      const live = lastCheck && (lastCheck.state === 'checking' || (lastCheck.state === 'retrying' && item.state === 'checking'));
      if (live && items[items.length - 1] === lastCheck) {
        return [...items.slice(0, -1), { ...item, id: lastCheck.id }];
      }
      return [...items, item];
    }

    default:
      return items;
  }
}

/**
 * Close out a turn: nothing may be left spinning or half-streamed.
 * `stopped` marks interrupted steps as not done rather than leaving them
 * looking like they are still in progress.
 */
function lastCheckOf(items: Item[]): CheckItem | undefined {
  return [...items].reverse().find((i): i is CheckItem => i.kind === 'check');
}

export function settle(items: Item[], stopped: boolean): Item[] {
  return items.map((it) => {
    if (it.kind === 'step' && it.tone === 'running') {
      return { ...it, tone: stopped ? 'blocked' : 'caution', verdict: stopped ? 'stopped' : 'no result' } as Step;
    }
    // Reason: only a check that is genuinely still running is closed out. A
    // "retrying" row followed by a later verdict is history — it says the
    // first check failed — and must keep saying so.
    if (it.kind === 'check' && (it.state === 'checking' || it.state === 'retrying') && it === lastCheckOf(items)) {
      return { ...it, state: 'unclear' } as CheckItem;
    }
    if (it.kind === 'assistant' && it.streaming) return { ...it, streaming: false };
    return it;
  });
}
