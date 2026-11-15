/**
 * A deliberately small Markdown renderer for the agent's replies.
 *
 * Reason: the model answers with **bold**, `code`, short lists and the odd
 * link. A full Markdown library is a large dependency (and an HTML-injection
 * surface) for that. This escapes everything first and then re-introduces
 * only the handful of tags below, so nothing the model — or a web page it
 * read aloud — writes can become live HTML.
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Inline marks, applied to already-escaped text. */
function inline(escaped: string): string {
  // Reason: code spans are lifted out first so that ** inside `code` stays
  // literal, then put back at the end.
  const codes: string[] = [];
  let out = escaped.replace(/`([^`\n]+)`/g, (_, code: string) => {
    codes.push(code);
    return `\u0000${codes.length - 1}\u0000`;
  });

  out = out
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*\n]*?)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>')
    // Only http(s) links become anchors; anything else stays as typed.
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>');

  return out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => `<code>${codes[Number(i)]}</code>`);
}

const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/;
const ORDERED = /^\s*(\d+)[.)]\s+/;
const HEADING = /^#{1,6}\s+(.*)$/;

export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; start: number; nested: boolean; rows: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length) html.push(`<p>${paragraph.join('<br>')}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) {
      const tag = list.ordered ? 'ol' : 'ul';
      // Reason: models write "1. Step" / indented bullets / "2. Step". The
      // bullets end the first <ol>, so the second must resume at 2 — without
      // `start` every step would be numbered 1.
      const attrs = (list.ordered && list.start !== 1 ? ` start="${list.start}"` : '') + (list.nested ? ' class="nested"' : '');
      html.push(`<${tag}${attrs}>${list.rows.map((r) => `<li>${r}</li>`).join('')}</${tag}>`);
    }
    list = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.trim().startsWith('```')) {
      flushParagraph();
      flushList();
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) body.push(lines[i++]);
      html.push(`<pre><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }

    const item = line.match(LIST_ITEM);
    if (item) {
      flushParagraph();
      const number = line.match(ORDERED);
      const ordered = !!number;
      const nested = /^\s{2,}/.test(line);
      if (list && (list.ordered !== ordered || list.nested !== nested)) flushList();
      list ??= { ordered, start: number ? Number(number[1]) : 1, nested, rows: [] };
      list.rows.push(inline(escapeHtml(item[1])));
      continue;
    }

    flushList();
    const heading = line.match(HEADING);
    if (heading) {
      flushParagraph();
      html.push(`<p><strong>${inline(escapeHtml(heading[1]))}</strong></p>`);
      continue;
    }
    paragraph.push(inline(escapeHtml(line)));
  }

  flushParagraph();
  flushList();
  return html.join('');
}
