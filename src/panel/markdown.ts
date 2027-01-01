import { mountText, type Handle } from '@openchamber/sdk/ui';

/**
 * Safe DOM-only Markdown renderer (no innerHTML). Handles headings, fenced code
 * blocks, bullet/numbered lists, blockquotes, and paragraphs while delegating
 * inline links/images to @openchamber/sdk/ui's mountText.
 */
export function renderSafeMarkdown(
  container: HTMLElement,
  source: string,
  onOpenUrl?: (url: string) => void,
): () => void {
  const handles: Handle<unknown>[] = [];
  const root = document.createElement('div');
  root.className = 'ocbd-md';

  const appendTextLine = (parent: HTMLElement, text: string): void => {
    const handle = mountText(parent, { text, onOpenUrl });
    handles.push(handle as Handle<unknown>);
  };

  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trimStart().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.appendChild(code);
      root.appendChild(pre);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const heading = document.createElement(`h${level}`);
      appendTextLine(heading, headingMatch[2].trim());
      root.appendChild(heading);
      i += 1;
      continue;
    }

    // Blockquote
    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      const bq = document.createElement('blockquote');
      appendTextLine(bq, quoteLines.join('\n'));
      root.appendChild(bq);
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const ul = document.createElement('ul');
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const li = document.createElement('li');
        appendTextLine(li, lines[i].replace(/^\s*[-*+]\s+/, ''));
        ul.appendChild(li);
        i += 1;
      }
      root.appendChild(ul);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const ol = document.createElement('ol');
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const li = document.createElement('li');
        appendTextLine(li, lines[i].replace(/^\s*\d+\.\s+/, ''));
        ol.appendChild(li);
        i += 1;
      }
      root.appendChild(ol);
      continue;
    }

    // Paragraph (coalesce consecutive non-block lines)
    const paraLines: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trimStart().startsWith('```') &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !lines[i].startsWith('>') &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    const p = document.createElement('p');
    appendTextLine(p, paraLines.join('\n'));
    root.appendChild(p);
  }

  container.appendChild(root);

  return () => {
    for (const handle of handles) {
      handle.dispose();
    }
    root.remove();
  };
}
