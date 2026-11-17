import { describe, expect, it } from 'vitest';
import { createSseParser } from './sse';
import { applyEvent, labelForStart, settle, type CheckItem, type Item, type Step, type UiEvent } from './turn';

describe('SSE parser', () => {
  it('emits a frame only once it is complete', () => {
    const p = createSseParser();
    expect(p.push('event: agent_event\ndata: {"a"')).toEqual([]);
    expect(p.push(':1}\n\n')).toEqual([{ event: 'agent_event', data: '{"a":1}' }]);
  });

  it('handles several frames in one chunk, and CRLF', () => {
    const p = createSseParser();
    const frames = p.push('event: a\r\ndata: 1\r\n\r\nevent: b\r\ndata: 2\r\n\r\nevent: c\r\ndata: 3');
    expect(frames).toEqual([
      { event: 'a', data: '1' },
      { event: 'b', data: '2' }
    ]);
    expect(p.push('\n\n')).toEqual([{ event: 'c', data: '3' }]);
  });

  it('joins multi-line data and ignores comments', () => {
    const p = createSseParser();
    expect(p.push(':keep-alive\n\ndata: one\ndata: two\n\n')).toEqual([{ event: 'message', data: 'one\ntwo' }]);
  });
});

const start = (id: string, tool: string, args: Record<string, unknown> = {}): UiEvent => ({ type: 'tool_start', id, tool, args });
const actionEnd = (id: string, status: string, extra: Record<string, unknown> = {}): UiEvent => ({
  type: 'tool_end',
  id,
  tool: 'click_element',
  isError: false,
  details: { kind: 'action', status, label: 'Click "Approve"', summary: 's', changes: [], foreground: false, tookMs: 0, ...extra },
  preview: ''
});

function run(events: UiEvent[]): Item[] {
  return events.reduce(applyEvent, [] as Item[]);
}
const stepOf = (items: Item[], id: string) => items.find((i) => i.kind === 'step' && i.id === id) as Step;

describe('turn reducer — the verdict decides the colour', () => {
  it('a step that landed is "done" — never "verified"', () => {
    // "Verified" is reserved for the result check. Seven "verified" ticks on a
    // sum that pressed the wrong digits is what the founder saw.
    const s = stepOf(run([start('1', 'click_element'), actionEnd('1', 'ok')]), '1');
    expect(s.tone).toBe('done');
    expect(s.verdict).toBe('done');
    expect(s.label).toBe('Click "Approve"');
  });

  it('a refused action is never shown as done', () => {
    const s = stepOf(run([start('1', 'click_element'), actionEnd('1', 'refused')]), '1');
    expect(s.tone).toBe('blocked');
    expect(s.verdict).toBe('not done');
  });

  it.each([
    ['no_change', 'no change'],
    ['unconfirmed', 'unconfirmed'],
    ['sent', 'sent, not checked']
  ])('%s is a caution, not a success', (status, verdict) => {
    const s = stepOf(run([start('1', 'click_element'), actionEnd('1', status)]), '1');
    expect(s.tone).toBe('caution');
    expect(s.verdict).toBe(verdict);
  });

  it('a failed action is an error', () => {
    expect(stepOf(run([start('1', 'click_element'), actionEnd('1', 'failed')]), '1').tone).toBe('error');
  });

  it('a verdict this UI has never heard of is a caution, not a tick', () => {
    const s = stepOf(run([start('1', 'click_element'), actionEnd('1', 'some_future_status')]), '1');
    expect(s.tone).toBe('caution');
  });

  it('carries foreground use and the change list', () => {
    const s = stepOf(
      run([start('1', 'press_key', { key: 'Ctrl+S' }), actionEnd('1', 'ok', { foreground: true, changes: ['+ [Window] Save As #e9'], tookMs: 640 })]),
      '1'
    );
    expect(s.foreground).toBe(true);
    expect(s.changes).toEqual(['+ [Window] Save As #e9']);
    expect(s.tookMs).toBe(640);
  });
});

describe('turn reducer — reads and text', () => {
  it('labels a read by the window that was actually read, and how fresh', () => {
    const items = run([
      start('1', 'get_screen_context', { windowFilter: 'calc', live: true }),
      { type: 'tool_end', id: '1', tool: 'get_screen_context', isError: false, details: { windowName: 'Calculator', source: 'live' }, preview: '' }
    ]);
    const s = stepOf(items, '1');
    expect(s.label).toBe('Read Calculator');
    expect(s.verdict).toBe('live');
    expect(s.acts).toBe(false);
  });

  it('streams assistant text into one bubble', () => {
    const items = run([
      { type: 'assistant_text', text: 'It', final: false },
      { type: 'assistant_text', text: 'It is 42.', final: false },
      { type: 'assistant_text', text: 'It is 42.', final: true }
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'assistant', text: 'It is 42.', streaming: false });
  });

  it('a message that was only tool calls leaves no empty bubble', () => {
    const items = run([
      { type: 'assistant_text', text: '', final: false },
      start('1', 'list_windows'),
      { type: 'assistant_text', text: '', final: true }
    ]);
    expect(items.filter((i) => i.kind === 'assistant')).toHaveLength(0);
  });

  it('text after a step starts a new bubble below it', () => {
    const items = run([
      { type: 'assistant_text', text: 'Let me check.', final: true },
      start('1', 'list_windows'),
      { type: 'assistant_text', text: 'Three windows are open.', final: true }
    ]);
    expect(items.map((i) => i.kind)).toEqual(['assistant', 'step', 'assistant']);
  });
});

describe('settle', () => {
  it('a stopped turn leaves nothing spinning', () => {
    const items = settle(run([start('1', 'click_element'), { type: 'assistant_text', text: 'Work', final: false }]), true);
    expect(stepOf(items, '1')).toMatchObject({ tone: 'blocked', verdict: 'stopped' });
    expect(items[1]).toMatchObject({ kind: 'assistant', streaming: false });
  });
});

describe('labels while running', () => {
  it('describes each tool in plain words', () => {
    expect(labelForStart('get_screen_context', {})).toBe('Looking at the screen');
    expect(labelForStart('open_application', { name: 'Calculator' })).toBe('Opening Calculator');
    expect(labelForStart('press_key', { key: 'Enter' })).toBe('Pressing Enter');
    expect(labelForStart('some_new_tool', {})).toBe('some new tool');
  });
});

describe('sequences', () => {
  it('each element keeps its own result, and a stop is visible', () => {
    const items = run([
      start('1', 'click_element', { elements: ['Urgent', 'Approve', 'Submit'] }),
      actionEnd('1', 'refused', {
        label: 'Click Urgent · Approve · Submit',
        steps: [
          { name: 'Urgent', status: 'ok', effect: 'Urgent' },
          { name: 'Approve', status: 'refused', effect: null }
        ],
        notAttempted: ['Submit']
      })
    ]);
    const s = stepOf(items, '1');
    expect(s.subSteps).toEqual([
      { name: 'Urgent', tone: 'done', effect: 'Urgent' },
      { name: 'Approve', tone: 'blocked', effect: 'not done' }
    ]);
    expect(s.notAttempted).toEqual(['Submit']);
    expect(s.tone).toBe('blocked');
  });

  it('a key that changed nothing says so', () => {
    const s = stepOf(
      run([start('1', 'click_element'), actionEnd('1', 'ok', { steps: [{ name: 'Nine', status: 'no_change', effect: null }] })]),
      '1'
    );
    expect(s.subSteps[0]).toEqual({ name: 'Nine', tone: 'caution', effect: 'no visible change' });
  });

  it('shows the elements while it runs', () => {
    expect(labelForStart('click_element', { elements: ['One', 'Two'] })).toBe('Clicking One · Two');
  });
});

const checks = (items: Item[]) => items.filter((i): i is CheckItem => i.kind === 'check');

describe('result check', () => {
  it('only an achieved outcome is "verified"', () => {
    const items = run([
      { type: 'result_check', phase: 'checking' },
      { type: 'result_check', phase: 'final', verdict: 'achieved', evidence: 'Display is 5,888' }
    ]);
    expect(checks(items)).toHaveLength(1);
    expect(checks(items)[0]).toMatchObject({ state: 'verified', evidence: 'Display is 5,888' });
  });

  it('a mismatch carries the problem', () => {
    const [c] = checks(run([{ type: 'result_check', phase: 'final', verdict: 'not_achieved', problem: 'entered 198 × 45' }]));
    expect(c).toMatchObject({ state: 'mismatch', problem: 'entered 198 × 45' });
  });

  it('a missing or unknown verdict is "unclear", never verified', () => {
    expect(checks(run([{ type: 'result_check', phase: 'final' }]))[0].state).toBe('unclear');
    expect(checks(run([{ type: 'result_check', phase: 'final', verdict: 'maybe' as never }]))[0].state).toBe('unclear');
  });

  it('a retry keeps the first verdict above the redone work', () => {
    const items = run([
      start('1', 'click_element'),
      actionEnd('1', 'ok'),
      { type: 'result_check', phase: 'checking' },
      { type: 'result_check', phase: 'retrying', verdict: 'not_achieved', problem: 'entered 198 × 45' },
      start('2', 'click_element'),
      actionEnd('2', 'ok'),
      { type: 'result_check', phase: 'checking' },
      { type: 'result_check', phase: 'final', verdict: 'achieved', evidence: 'Display is 5,888' }
    ]);
    expect(items.map((i) => (i.kind === 'check' ? i.state : i.kind))).toEqual(['step', 'retrying', 'step', 'verified']);
    expect(checks(items)[1].retried).toBe(true);
    // Ending the turn must not rewrite the history row (seen in the app: it
    // turned into "Couldn't confirm").
    expect(checks(settle(items, false)).map((c) => c.state)).toEqual(['retrying', 'verified']);
  });

  it('a mismatch after a retry with no redo is marked as retried', () => {
    const items = run([
      { type: 'result_check', phase: 'checking' },
      { type: 'result_check', phase: 'retrying', verdict: 'not_achieved', problem: 'x' },
      { type: 'assistant_text', text: 'Memory recall is disabled.', final: true },
      { type: 'result_check', phase: 'final', verdict: 'not_achieved', problem: 'x' }
    ]);
    expect(checks(items).map((c) => [c.state, c.retried])).toEqual([['retrying', false], ['mismatch', true]]);
    expect(checks(settle(items, false))[0].state).toBe('retrying');
  });

  it('a check still running when the turn ends is not left spinning', () => {
    expect(checks(settle(run([{ type: 'result_check', phase: 'checking' }]), false))[0].state).toBe('unclear');
  });
});
