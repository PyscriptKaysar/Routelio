import { describe, expect, it } from 'vitest';
import { createSseParser } from './sse';
import { applyEvent, labelForStart, settle, type Item, type Step, type UiEvent } from './turn';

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
  it('a verified action is done', () => {
    const s = stepOf(run([start('1', 'click_element'), actionEnd('1', 'ok')]), '1');
    expect(s.tone).toBe('done');
    expect(s.verdict).toBe('verified');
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
    ['sent', 'sent, not verified']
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
