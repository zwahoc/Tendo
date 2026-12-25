/** Read Calendar's HTML fragments without mounting provider-controlled markup. */
export function calendarDescriptionText(value: string): string {
  const template = document.createElement('template');
  template.innerHTML = value;
  const blocks = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
  const ignored = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'TEMPLATE']);
  function read(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (!(node instanceof Element)) return Array.from(node.childNodes, read).join('');
    const tag = node.tagName.toUpperCase();
    if (ignored.has(tag) || node.hasAttribute('hidden')) return '';
    if (tag === 'BR') return '\n';
    const text = Array.from(node.childNodes, read).join('');
    if (tag === 'A') {
      const href = node.getAttribute('href') ?? '';
      // Preserve useful link destinations as text, never as active HTML.
      if (/^https?:\/\//i.test(href) && !text.includes(href)) return `${text} (${href})`;
    }
    return blocks.has(tag) ? `\n${text}\n` : text;
  }
  return read(template.content).replace(/\u00a0/g, ' ').replace(/[\t ]+\n/g, '\n')
    .replace(/\n[\t ]+/g, '\n').replace(/\n{2,}/g, '\n').trim();
}
