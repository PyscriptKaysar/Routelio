/**
 * Talks to the Pi Agent service over HTTP, reading its event stream as it
 * happens.
 *
 * Reason: the Tauri command `agent_chat` buffers the whole response and
 * returns only the final message, so nothing can be shown while the agent
 * works. The Chat view connects to the service directly instead; the command
 * (and the dev panel that uses it) is left exactly as it was.
 */

import { createSseParser } from './sse';
import type { UiEvent } from './turn';

async function post(baseUrl: string, path: string): Promise<void> {
  await fetch(`${baseUrl}${path}`, { method: 'POST' });
}

/** Abort the run in progress. The stream then ends with an error frame. */
export const stopRun = (baseUrl: string) => post(baseUrl, '/stop');

/** Forget the conversation so far. */
export const resetConversation = (baseUrl: string) => post(baseUrl, '/reset');

/**
 * Send a message and call `onEvent` for every step until the agent is done.
 * Resolves when the turn finishes; rejects with a readable message if the
 * agent reports an error or the connection drops mid-turn.
 */
export async function streamChat(
  baseUrl: string,
  message: string,
  onEvent: (event: UiEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
      signal
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new Error("Couldn't reach the agent. It may have stopped — try restarting it.");
  }
  if (!response.ok || !response.body) {
    throw new Error(`The agent answered with an error (${response.status}).`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = createSseParser();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    for (const frame of parser.push(decoder.decode(value, { stream: true }))) {
      if (frame.event === 'agent_event') {
        onEvent((JSON.parse(frame.data) as { event: UiEvent }).event);
      } else if (frame.event === 'done') {
        return;
      } else if (frame.event === 'error') {
        const { error } = JSON.parse(frame.data) as { error?: string };
        throw new Error(error || 'The agent stopped with an error.');
      }
    }
  }

  // Reason: a stream that ends without "done" means the agent died mid-turn.
  // Saying so beats leaving a spinner running forever.
  throw new Error('The connection to the agent closed before it finished.');
}
