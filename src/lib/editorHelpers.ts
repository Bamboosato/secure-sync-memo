export type MarkdownToolbarAction =
  | 'heading'
  | 'bold'
  | 'checklist'
  | 'bullet'
  | 'code'
  | 'link';

export interface TextEditResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

const CHECKLIST_LINE_RE = /^(\s*[-*]\s+)\[[ xX]\](?:\s+(.*))?$/;
const BULLET_LINE_RE = /^(\s*[-*])(\s+)(.*)$/;
const OL_LINE_RE = /^(\s*)(\d+)(\.\s+)(.*)$/;

function getLineBounds(text: string, pos: number): { start: number; end: number } {
  const start = text.lastIndexOf('\n', Math.max(0, pos) - 1) + 1;
  const rawEnd = text.indexOf('\n', pos);
  const end =
    rawEnd === -1
      ? text.length
      : rawEnd > start && text[rawEnd - 1] === '\r'
        ? rawEnd - 1
        : rawEnd;
  return { start, end };
}

export function continueMarkdownListOnEnter(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): TextEditResult | null {
  if (selectionStart !== selectionEnd) {
    return null;
  }

  const { start, end } = getLineBounds(text, selectionStart);
  const line = text.slice(start, end);
  const caretInLine = selectionStart - start;

  const checklistMatch = CHECKLIST_LINE_RE.exec(line);
  if (checklistMatch) {
    const closeBracketIdx = line.indexOf(']');
    const afterBracket = line.slice(closeBracketIdx + 1);
    const spaceMatch = /^\s+/.exec(afterBracket);
    const markerEnd = closeBracketIdx + 1 + (spaceMatch ? spaceMatch[0].length : 0);
    if (caretInLine < markerEnd) {
      return null;
    }
    const content = checklistMatch[2] ?? '';
    if (content.trim() === '' && caretInLine >= markerEnd) {
      const nextValue = text.slice(0, start) + text.slice(end);
      return { value: nextValue, selectionStart: start, selectionEnd: start };
    }
    const insertion = `\n${checklistMatch[1]}[ ] `;
    const nextValue =
      text.slice(0, selectionStart) + insertion + text.slice(selectionEnd);
    const nextCaret = selectionStart + insertion.length;
    return { value: nextValue, selectionStart: nextCaret, selectionEnd: nextCaret };
  }

  const bulletMatch = BULLET_LINE_RE.exec(line);
  if (bulletMatch) {
    const markerEnd = bulletMatch[1]!.length + bulletMatch[2]!.length;
    if (caretInLine < markerEnd) {
      return null;
    }
    if ((bulletMatch[3] ?? '').trim() === '' && caretInLine >= markerEnd) {
      const nextValue = text.slice(0, start) + text.slice(end);
      return { value: nextValue, selectionStart: start, selectionEnd: start };
    }
    const insertion = `\n${bulletMatch[1]}${bulletMatch[2]}`;
    const nextValue =
      text.slice(0, selectionStart) + insertion + text.slice(selectionEnd);
    const nextCaret = selectionStart + insertion.length;
    return { value: nextValue, selectionStart: nextCaret, selectionEnd: nextCaret };
  }

  const olMatch = OL_LINE_RE.exec(line);
  if (olMatch) {
    const markerEnd =
      olMatch[1]!.length + olMatch[2]!.length + olMatch[3]!.length;
    if (caretInLine < markerEnd) {
      return null;
    }
    if ((olMatch[4] ?? '').trim() === '' && caretInLine >= markerEnd) {
      const nextValue = text.slice(0, start) + text.slice(end);
      return { value: nextValue, selectionStart: start, selectionEnd: start };
    }
    const nextNumber = Number.parseInt(olMatch[2]!, 10) + 1;
    const insertion = `\n${olMatch[1]}${nextNumber}${olMatch[3]}`;
    const nextValue =
      text.slice(0, selectionStart) + insertion + text.slice(selectionEnd);
    const nextCaret = selectionStart + insertion.length;
    return { value: nextValue, selectionStart: nextCaret, selectionEnd: nextCaret };
  }

  return null;
}

export function applyMarkdownToolbarAction(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  action: MarkdownToolbarAction,
): TextEditResult {
  const start = Math.min(selectionStart, selectionEnd);
  const end = Math.max(selectionStart, selectionEnd);
  const selected = text.slice(start, end);

  if (action === 'heading') {
    const { start: lineStart, end: lineEnd } = getLineBounds(text, start);
    const line = text.slice(lineStart, lineEnd);

    const removeMatch = /^####\s+/.exec(line);
    if (removeMatch) {
      const removedLen = removeMatch[0].length;
      const nextValue = text.slice(0, lineStart) + line.slice(removedLen) + text.slice(lineEnd);
      return {
        value: nextValue,
        selectionStart: Math.max(lineStart, start - removedLen),
        selectionEnd: Math.max(lineStart, end - removedLen),
      };
    }

    if (/^#{1,3}\s+/.test(line)) {
      const nextValue = text.slice(0, lineStart) + '#' + text.slice(lineStart);
      return {
        value: nextValue,
        selectionStart: start + 1,
        selectionEnd: end + 1,
      };
    }

    const prefix = '## ';
    const nextValue = text.slice(0, lineStart) + prefix + text.slice(lineStart);
    return {
      value: nextValue,
      selectionStart: start + prefix.length,
      selectionEnd: end + prefix.length,
    };
  }

  if (action === 'bold') {
    if (selected.length > 0) {
      const wrapped = `**${selected}**`;
      const nextValue = text.slice(0, start) + wrapped + text.slice(end);
      return {
        value: nextValue,
        selectionStart: start + 2,
        selectionEnd: end + 2,
      };
    }
    const placeholder = '太字';
    const nextValue = text.slice(0, start) + `**${placeholder}**` + text.slice(end);
    return {
      value: nextValue,
      selectionStart: start + 2,
      selectionEnd: start + 2 + placeholder.length,
    };
  }

  if (action === 'code') {
    if (selected.includes('\n')) {
      const wrapped = `\`\`\`\n${selected}\n\`\`\``;
      const nextValue = text.slice(0, start) + wrapped + text.slice(end);
      return {
        value: nextValue,
        selectionStart: start + 4,
        selectionEnd: start + 4 + selected.length,
      };
    }
    if (selected.length > 0) {
      const wrapped = `\`${selected}\``;
      const nextValue = text.slice(0, start) + wrapped + text.slice(end);
      return {
        value: nextValue,
        selectionStart: start + 1,
        selectionEnd: end + 1,
      };
    }
    const placeholder = 'code';
    const nextValue = text.slice(0, start) + `\`${placeholder}\`` + text.slice(end);
    return {
      value: nextValue,
      selectionStart: start + 1,
      selectionEnd: start + 1 + placeholder.length,
    };
  }

  if (action === 'link') {
    const trimmed = selected.trim();
    if (selected.length > 0 && /^https?:\/\//i.test(trimmed)) {
      const label = 'リンク';
      const nextValue = text.slice(0, start) + `[${label}](${trimmed})` + text.slice(end);
      return {
        value: nextValue,
        selectionStart: start + 1,
        selectionEnd: start + 1 + label.length,
      };
    }
    if (selected.length > 0) {
      const urlPlaceholder = 'https://';
      const nextValue =
        text.slice(0, start) + `[${selected}](${urlPlaceholder})` + text.slice(end);
      const urlStart = start + selected.length + 3;
      return {
        value: nextValue,
        selectionStart: urlStart,
        selectionEnd: urlStart + urlPlaceholder.length,
      };
    }
    const labelPlaceholder = 'テキスト';
    const nextValue =
      text.slice(0, start) + `[${labelPlaceholder}](https://)` + text.slice(end);
    return {
      value: nextValue,
      selectionStart: start + 1,
      selectionEnd: start + 1 + labelPlaceholder.length,
    };
  }

  // Line-based actions: 'checklist' | 'bullet'
  const blockStart = text.lastIndexOf('\n', Math.max(0, start) - 1) + 1;
  const endCursor = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const { end: blockEnd } = getLineBounds(text, endCursor);
  const blockLines = text.slice(blockStart, blockEnd).split('\n');

  const transformed = blockLines.map((line) => {
    if (action === 'checklist') {
      if (CHECKLIST_LINE_RE.test(line)) {
        return line;
      }
      const bulletMatch = /^(\s*)[-*]\s+(.*)$/.exec(line);
      if (bulletMatch) {
        return `${bulletMatch[1]}- [ ] ${bulletMatch[2]}`;
      }
      return `- [ ] ${line}`;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      return line;
    }
    return `- ${line}`;
  });

  const replacement = transformed.join('\n');
  const nextValue = text.slice(0, blockStart) + replacement + text.slice(blockEnd);

  if (start === end && blockLines.length === 1) {
    const delta = replacement.length - (blockEnd - blockStart);
    const nextCaret = Math.max(blockStart, start + delta);
    return {
      value: nextValue,
      selectionStart: nextCaret,
      selectionEnd: nextCaret,
    };
  }

  return {
    value: nextValue,
    selectionStart: blockStart,
    selectionEnd: blockStart + replacement.length,
  };
}

export function getNoteBodyStats(body: string): { chars: number; lines: number } {
  return {
    chars: Array.from(body).length,
    lines: body.length === 0 ? 0 : body.split(/\r?\n/).length,
  };
}

export function attachToolbarRovingFocusFallback(bar: HTMLElement): () => void {
  if ('focusGroup' in HTMLElement.prototype) {
    return () => {};
  }

  const getItems = () => Array.from(bar.querySelectorAll<HTMLButtonElement>('button'));
  const items = getItems();
  items.forEach((btn, idx) => {
    btn.tabIndex = idx === 0 ? 0 : -1;
  });

  const onFocusIn = (e: FocusEvent) => {
    const target = e.target;
    if (!(target instanceof HTMLButtonElement)) return;
    const currentItems = getItems();
    if (!currentItems.includes(target)) return;
    currentItems.forEach((btn) => {
      btn.tabIndex = btn === target ? 0 : -1;
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const currentItems = getItems();
    if (currentItems.length === 0) return;

    const active = document.activeElement;
    const currentIdx =
      active instanceof HTMLButtonElement ? currentItems.indexOf(active) : -1;
    if (currentIdx === -1) return;

    const rtl = getComputedStyle(bar).direction === 'rtl';
    let nextIdx: number | null = null;

    if (e.key === 'ArrowRight') {
      const step = rtl ? -1 : 1;
      nextIdx = (currentIdx + step + currentItems.length) % currentItems.length;
    } else if (e.key === 'ArrowLeft') {
      const step = rtl ? 1 : -1;
      nextIdx = (currentIdx + step + currentItems.length) % currentItems.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = currentItems.length - 1;
    }

    if (nextIdx === null) return;
    e.preventDefault();
    const targetBtn = currentItems[nextIdx];
    if (!targetBtn) return;
    currentItems.forEach((btn) => {
      btn.tabIndex = btn === targetBtn ? 0 : -1;
    });
    targetBtn.focus();
  };

  bar.addEventListener('focusin', onFocusIn);
  bar.addEventListener('keydown', onKeyDown);

  return () => {
    bar.removeEventListener('focusin', onFocusIn);
    bar.removeEventListener('keydown', onKeyDown);
  };
}
