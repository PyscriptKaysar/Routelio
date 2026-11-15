/**
 * The transcript model: what one turn of work looks like on screen, and how
 * each event from the agent changes it.
 *
 * Reason: kept free of Svelte and of `fetch` so the rules can be unit-tested —
 * above all the rule that a step's colour comes from the engine's verdict and
 * nothing else. A refused click must never render as a green tick because the
 * tool call itself "succeeded".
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
    };

/**
 * How a finished step is shown.
 * - done:    it worked and that was verified (or it was a read)
 * - caution: delivered, but not confirmed — unconfirmed / no change / sent
 * - blocked: deliberately not done — refused
 * - error:   it broke
 */
export type Tone = 'running' | 'done' | 'caution' | 'blocked' | 'error';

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
}

export interface TextItem {
  kind: 'user' | 'assistant' | 'error';
  id: string;
  text: string;
  /** Assistant text still streaming in. */
  streaming?: boolean;
}

export type Item = TextItem | Step;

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
    case 'click_element':
      return 'Clicking';
    case 'type_text':
      return `Typing “${clip(str(args.text), 32)}”`;
    case 'press_key':
      return `Pressing ${str(args.key) || 'a key'}`;
    default:
      return tool.replace(/_/g, ' ');
  }
}

const VERDICTS: Record<string, { tone: Tone; verdict: string }> = {
  ok: { tone: 'done', verdict: 'verified' },
  unconfirmed: { tone: 'caution', verdict: 'unconfirmed' },
  sent: { tone: 'caution', verdict: 'sent, not verified' },
  no_change: { tone: 'caution', verdict: 'no change' },
  refused: { tone: 'blocked', verdict: 'not done' },
  failed: { tone: 'error', verdict: 'failed' }
};

/** Fold a finished tool call into its step. */
function finishStep(step: Step, event: Extract<UiEvent, { type: 'tool_end' }>): Step {
  const d = event.details ?? {};

  if (d.kind === 'action') {
    // Reason: unknown status → caution, never "done". If the engine ever
    // adds a verdict this UI doesn't know, it must not show up as a tick.
    const v = VERDICTS[str(d.status)] ?? { tone: 'caution' as Tone, verdict: str(d.status) || 'unknown' };
    return {
      ...step,
      label: str(d.label) || step.label,
      tone: v.tone,
      verdict: v.verdict,
      foreground: d.foreground === true,
      summary: str(d.summary),
      changes: Array.isArray(d.changes) ? d.changes.map(String) : [],
      tookMs: typeof d.tookMs === 'number' && d.tookMs > 0 ? d.tookMs : null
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
        tookMs: null
      };
      return [...items, step];
    }

    case 'tool_end':
      return items.map((it) => (it.kind === 'step' && it.id === event.id ? finishStep(it, event) : it));

    default:
      return items;
  }
}

/**
 * Close out a turn: nothing may be left spinning or half-streamed.
 * `stopped` marks interrupted steps as not done rather than leaving them
 * looking like they are still in progress.
 */
export function settle(items: Item[], stopped: boolean): Item[] {
  return items.map((it) => {
    if (it.kind === 'step' && it.tone === 'running') {
      return { ...it, tone: stopped ? 'blocked' : 'caution', verdict: stopped ? 'stopped' : 'no result' } as Step;
    }
    if (it.kind === 'assistant' && it.streaming) return { ...it, streaming: false };
    return it;
  });
}
