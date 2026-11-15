/**
 * Incremental Server-Sent-Events parser.
 *
 * Reason: `fetch` hands the response over in arbitrary chunks — a frame can
 * arrive split in half, or three at once. This keeps the unfinished tail
 * between chunks and only emits whole frames. (EventSource can't be used: it
 * is GET-only, and the agent's /chat is a POST.)
 */

export interface SseFrame {
  event: string;
  data: string;
}

export function createSseParser() {
  let buffer = '';

  return {
    /** Feed the next chunk; get back every frame it completed. */
    push(chunk: string): SseFrame[] {
      buffer += chunk.replace(/\r\n/g, '\n');
      const frames: SseFrame[] = [];

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const raw = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        let event = 'message';
        const data: string[] = [];
        for (const line of raw.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
          // Comment lines (":keep-alive") and unknown fields are ignored.
        }
        if (data.length > 0) frames.push({ event, data: data.join('\n') });

        boundary = buffer.indexOf('\n\n');
      }
      return frames;
    }
  };
}
