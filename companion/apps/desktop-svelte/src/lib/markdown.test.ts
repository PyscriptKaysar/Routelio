import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';

describe('renderMarkdown', () => {
  it('never lets HTML through', () => {
    const html = renderMarkdown('<img src=x onerror=alert(1)> and <script>x</script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;img');
  });

  it('escapes HTML inside code and bold too', () => {
    expect(renderMarkdown('`<b>` **<i>**')).toBe('<p><code>&lt;b&gt;</code> <strong>&lt;i&gt;</strong></p>');
  });

  it('renders bold, code and line breaks', () => {
    expect(renderMarkdown('It says **81**.\nPress `Ctrl+S`.')).toBe(
      '<p>It says <strong>81</strong>.<br>Press <code>Ctrl+S</code>.</p>'
    );
  });

  it('keeps ** literal inside code spans', () => {
    expect(renderMarkdown('`a ** b`')).toBe('<p><code>a ** b</code></p>');
  });

  it('renders bullet and numbered lists', () => {
    expect(renderMarkdown('Open:\n- Notepad\n- Chrome')).toBe('<p>Open:</p><ul><li>Notepad</li><li>Chrome</li></ul>');
    expect(renderMarkdown('1. First\n2. Second')).toBe('<ol><li>First</li><li>Second</li></ol>');
  });

  it('keeps numbering across steps that have nested bullets', () => {
    const html = renderMarkdown('1. Name\n   - Result: OK\n2. Approve\n   - Result: REFUSED');
    expect(html).toBe(
      '<ol><li>Name</li></ol><ul class="nested"><li>Result: OK</li></ul>' +
        '<ol start="2"><li>Approve</li></ol><ul class="nested"><li>Result: REFUSED</li></ul>'
    );
  });

  it('only links http(s) URLs', () => {
    expect(renderMarkdown('[docs](https://example.com/a)')).toContain('<a href="https://example.com/a"');
    expect(renderMarkdown('[x](javascript:alert(1))')).not.toContain('<a ');
  });

  it('renders fenced code verbatim', () => {
    expect(renderMarkdown('```\nnpm i <pkg>\n**not bold**\n```')).toBe('<pre><code>npm i &lt;pkg&gt;\n**not bold**</code></pre>');
  });

  it('separates paragraphs on blank lines', () => {
    expect(renderMarkdown('One.\n\nTwo.')).toBe('<p>One.</p><p>Two.</p>');
  });
});
