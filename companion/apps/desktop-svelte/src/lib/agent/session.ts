/**
 * The app's connection to its backend, and the conversation in progress.
 *
 * Reason: this lives in module-level stores rather than in the Chat component
 * so that switching to another view and back doesn't wipe the transcript or
 * orphan a run that is still going.
 */

import { get, writable } from 'svelte/store';
import { getAgentStatus, getEngineStatus, startAgent, startEngine } from '../tauri';
import { resetConversation, stopRun, streamChat } from './client';
import { applyEvent, settle, type Item } from './turn';

export interface Backend {
  phase: 'starting' | 'ready' | 'error';
  /** http://127.0.0.1:<port> once the agent is up. */
  baseUrl: string | null;
  /** Is the capture engine running? Without it there is nothing to see or act on. */
  watching: boolean;
  error: string | null;
}

export const backend = writable<Backend>({ phase: 'starting', baseUrl: null, watching: false, error: null });
export const items = writable<Item[]>([]);
export const busy = writable(false);

let starting: Promise<void> | null = null;

/**
 * Start the engine and the agent if they aren't running.
 *
 * Reason: until now both had to be switched on by hand in the developer
 * panel. A product that needs two hidden toggles before it answers "hello"
 * isn't one.
 */
export function ensureBackend(): Promise<void> {
  if (starting) return starting;
  starting = (async () => {
    backend.update((b) => ({ ...b, phase: 'starting', error: null }));
    try {
      let engine = await getEngineStatus();
      if (engine.state !== 'running') engine = await startEngine();

      let agent = await getAgentStatus();
      if (agent.state !== 'running' || !agent.port) agent = await startAgent();
      if (agent.state !== 'running' || !agent.port) {
        throw new Error(agent.error || "The agent service didn't start.");
      }

      backend.set({
        phase: 'ready',
        baseUrl: `http://127.0.0.1:${agent.port}`,
        watching: engine.state === 'running',
        // Reason: the agent can still answer from memory with the engine
        // down, so this is a warning to show, not a failure to stop on.
        error: engine.state === 'running' ? null : engine.error || 'The screen engine is not running.'
      });
    } catch (err) {
      backend.set({
        phase: 'error',
        baseUrl: null,
        watching: false,
        error: err instanceof Error ? err.message : String(err)
      });
    } finally {
      starting = null;
    }
  })();
  return starting;
}

let counter = 0;
let controller: AbortController | null = null;
let stopRequested = false;

/** Send a message and stream the agent's work into `items`. */
export async function send(text: string): Promise<void> {
  const message = text.trim();
  if (!message || get(busy)) return;

  const { baseUrl } = get(backend);
  if (!baseUrl) {
    items.update((list) => [
      ...list,
      { kind: 'user', id: `u${counter++}`, text: message },
      { kind: 'error', id: `e${counter++}`, text: "Routelio isn't running yet. Wait for it to start, or press Retry above." }
    ]);
    return;
  }

  items.update((list) => [...list, { kind: 'user', id: `u${counter++}`, text: message }]);
  busy.set(true);
  stopRequested = false;
  controller = new AbortController();

  try {
    await streamChat(baseUrl, message, (event) => items.update((list) => applyEvent(list, event)), controller.signal);
    items.update((list) => settle(list, false));
  } catch (err) {
    items.update((list) => {
      const settled = settle(list, stopRequested);
      if (stopRequested) return settled;
      const reason = err instanceof Error ? err.message : String(err);
      return [...settled, { kind: 'error', id: `e${counter++}`, text: reason }];
    });
    // Reason: a dropped connection usually means the agent process died.
    // Re-check so the status bar tells the truth and offers a restart.
    if (!stopRequested) void ensureBackend();
  } finally {
    busy.set(false);
    controller = null;
  }
}

/** Stop the run in progress. */
export async function stop(): Promise<void> {
  const { baseUrl } = get(backend);
  if (!get(busy) || !baseUrl) return;
  stopRequested = true;
  try {
    // Reason: ask the agent to abort first so it stops acting on the desktop;
    // closing our end of the stream alone would leave it clicking.
    await stopRun(baseUrl);
  } finally {
    controller?.abort();
  }
}

/** Clear the transcript and the agent's memory of this conversation. */
export async function newChat(): Promise<void> {
  if (get(busy)) await stop();
  items.set([]);
  const { baseUrl } = get(backend);
  if (baseUrl) await resetConversation(baseUrl).catch(() => {});
}
