export type TableAlignment = 'left' | 'center' | 'right' | null;

export interface ChecklistItem {
  lineIndex: number;
  checked: boolean;
  text: string;
}

export type MarkdownBlock =
  | { type: 'code'; lang: string; code: string }
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'hr' }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'checklist'; items: ChecklistItem[] }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; start: number; items: string[] }
  | {
      type: 'table';
      headers: string[];
      alignments: TableAlignment[];
      rows: string[][];
    }
  | { type: 'paragraph'; lines: string[] };

export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'del'; value: string }
  | { type: 'strong'; value: string }
  | { type: 'em'; value: string }
  | { type: 'link'; label: string; href: string };

const HEADING_RE = /^(#{1,4})\s+(.+)$/;
const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const BLOCKQUOTE_RE = /^>(?:\s?(.*))$/;
const CHECKLIST_RE = /^\s*[-*]\s+\[([ xX])\]\s*(.*)$/;
const UL_RE = /^\s*[-*]\s+(.+)$/;
const OL_RE = /^\s*(\d+)\.\s+(.+)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;

function splitTableRow(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let i = 0;

  while (i < line.length) {
    const ch = line[i]!;
    if (ch === '\\' && line[i + 1] === '|') {
      current += '|';
      i += 2;
      continue;
    }
    if (ch === '|') {
      cells.push(current);
      current = '';
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  cells.push(current);

  if (cells.length > 0 && cells[0]!.trim() === '') {
    cells.shift();
  }
  if (cells.length > 0 && cells[cells.length - 1]!.trim() === '') {
    cells.pop();
  }

  return cells.map((cell) => cell.trim());
}

function parseTableSeparator(line: string): TableAlignment[] | null {
  if (!TABLE_SEP_RE.test(line)) {
    return null;
  }
  const cells = splitTableRow(line);
  if (cells.length === 0) {
    return null;
  }
  return cells.map((cell) => {
    const startsColon = cell.startsWith(':');
    const endsColon = cell.endsWith(':');
    if (startsColon && endsColon) return 'center';
    if (startsColon) return 'left';
    if (endsColon) return 'right';
    return null;
  });
}

function tryParseTable(
  lines: string[],
  startIndex: number,
): {
  headers: string[];
  alignments: TableAlignment[];
  rows: string[][];
  nextIndex: number;
} | null {
  const headerLine = lines[startIndex];
  const sepLine = lines[startIndex + 1];
  if (!headerLine || !sepLine || !headerLine.includes('|')) {
    return null;
  }

  const alignments = parseTableSeparator(sepLine);
  if (!alignments) {
    return null;
  }

  const headers = splitTableRow(headerLine);
  if (headers.length === 0 || headers.length !== alignments.length) {
    return null;
  }

  const colCount = headers.length;
  const rows: string[][] = [];
  let idx = startIndex + 2;

  while (idx < lines.length) {
    const rowLine = lines[idx] ?? '';
    if (
      rowLine.trim() === '' ||
      !rowLine.includes('|') ||
      isNonParagraphStart(lines, idx)
    ) {
      break;
    }
    const rawCells = splitTableRow(rowLine);
    const normalized = Array.from({ length: colCount }, (_, col) => rawCells[col] ?? '');
    rows.push(normalized);
    idx += 1;
  }

  return { headers, alignments, rows, nextIndex: idx };
}

function isNonParagraphStart(lines: string[], index: number): boolean {
  const line = lines[index] ?? '';
  return (
    line.startsWith('```') ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    BLOCKQUOTE_RE.test(line) ||
    CHECKLIST_RE.test(line) ||
    UL_RE.test(line) ||
    OL_RE.test(line)
  );
}

function isTableStart(lines: string[], index: number): boolean {
  const headerLine = lines[index];
  const sepLine = lines[index + 1];
  if (!headerLine || !sepLine || !headerLine.includes('|')) {
    return false;
  }
  const alignments = parseTableSeparator(sepLine);
  if (!alignments) {
    return false;
  }
  return splitTableRow(headerLine).length === alignments.length;
}

export function parseMarkdownBlocks(content: string): MarkdownBlock[] {
  const lines = content.split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      if (i < lines.length && (lines[i] ?? '').startsWith('```')) {
        i += 1;
      }
      continue;
    }

    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = Math.min(4, Math.max(1, headingMatch[1]?.length ?? 1)) as
        | 1
        | 2
        | 3
        | 4;
      blocks.push({ type: 'heading', level, text: headingMatch[2] ?? '' });
      i += 1;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const match = BLOCKQUOTE_RE.exec(lines[i] ?? '');
        if (!match) break;
        quoteLines.push(match[1] ?? '');
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    if (CHECKLIST_RE.test(line)) {
      const items: ChecklistItem[] = [];
      while (i < lines.length) {
        const match = CHECKLIST_RE.exec(lines[i] ?? '');
        if (!match) break;
        items.push({
          lineIndex: i,
          checked: (match[1] ?? ' ').toLowerCase() === 'x',
          text: match[2] ?? '',
        });
        i += 1;
      }
      blocks.push({ type: 'checklist', items });
      continue;
    }

    if (UL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const candidate = lines[i] ?? '';
        if (CHECKLIST_RE.test(candidate)) break;
        const match = UL_RE.exec(candidate);
        if (!match) break;
        items.push(match[1] ?? '');
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    const olFirstMatch = OL_RE.exec(line);
    if (olFirstMatch) {
      const start = Number.parseInt(olFirstMatch[1] ?? '1', 10) || 1;
      const items: string[] = [];
      while (i < lines.length) {
        const match = OL_RE.exec(lines[i] ?? '');
        if (!match) break;
        items.push(match[2] ?? '');
        i += 1;
      }
      blocks.push({ type: 'ol', start, items });
      continue;
    }

    const table = tryParseTable(lines, i);
    if (table) {
      blocks.push({
        type: 'table',
        headers: table.headers,
        alignments: table.alignments,
        rows: table.rows,
      });
      i = table.nextIndex;
      continue;
    }

    if (line.trim() === '') {
      i += 1;
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() !== '' &&
      !isNonParagraphStart(lines, i) &&
      !isTableStart(lines, i)
    ) {
      paraLines.push(lines[i] ?? '');
      i += 1;
    }
    blocks.push({ type: 'paragraph', lines: paraLines });
  }

  return blocks;
}

const TRAILING_PUNCT_RE = /[.,;:!?、。」』）】]$/;

function countOccurrences(str: string, char: string): number {
  let count = 0;
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === char) count += 1;
  }
  return count;
}

function splitTrailingUrlSuffix(rawUrl: string): { url: string; suffix: string } {
  let url = rawUrl;
  let suffix = '';

  while (url.length > 0) {
    const lastChar = url[url.length - 1]!;
    if (TRAILING_PUNCT_RE.test(lastChar)) {
      suffix = lastChar + suffix;
      url = url.slice(0, -1);
      continue;
    }
    if (lastChar === ')' && countOccurrences(url, ')') > countOccurrences(url, '(')) {
      suffix = lastChar + suffix;
      url = url.slice(0, -1);
      continue;
    }
    if (lastChar === ']' && countOccurrences(url, ']') > countOccurrences(url, '[')) {
      suffix = lastChar + suffix;
      url = url.slice(0, -1);
      continue;
    }
    if (lastChar === '}' && countOccurrences(url, '}') > countOccurrences(url, '{')) {
      suffix = lastChar + suffix;
      url = url.slice(0, -1);
      continue;
    }
    break;
  }

  return { url, suffix };
}

export function parseInlineTokens(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const tokenRegex =
    /(`[^`]+`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|~~[^~]+~~|\*\*[^*]+\*\*|\*[^*]+\*|https?:\/\/[^\s<>"'`、。」』）】「『（【]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }

    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
    } else if (raw.startsWith('[') && match[2] && match[3]) {
      tokens.push({ type: 'link', label: match[2], href: match[3] });
    } else if (raw.startsWith('~~') && raw.endsWith('~~')) {
      tokens.push({ type: 'del', value: raw.slice(2, -2) });
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ type: 'strong', value: raw.slice(2, -2) });
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push({ type: 'em', value: raw.slice(1, -1) });
    } else if (raw.startsWith('http://') || raw.startsWith('https://')) {
      const { url, suffix } = splitTrailingUrlSuffix(raw);
      if (url) {
        tokens.push({ type: 'link', label: url, href: url });
        if (suffix) {
          tokens.push({ type: 'text', value: suffix });
        }
      } else {
        tokens.push({ type: 'text', value: raw });
      }
    } else {
      tokens.push({ type: 'text', value: raw });
    }

    lastIndex = match.index + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return tokens;
}

const TOGGLE_CHECKLIST_LINE_RE = /^(\s*[-*]\s+\[)([ xX])(\].*)$/;

export function toggleMarkdownChecklistLine(content: string, lineIndex: number): string {
  if (lineIndex < 0) {
    return content;
  }

  const parts = content.split(/(\r?\n)/);
  const partIndex = lineIndex * 2;
  if (partIndex >= parts.length) {
    return content;
  }

  let inCodeFence = false;
  for (let i = 0; i <= lineIndex; i += 1) {
    const line = parts[i * 2] ?? '';
    if (line.startsWith('```')) {
      if (i === lineIndex) {
        return content;
      }
      inCodeFence = !inCodeFence;
    }
  }

  if (inCodeFence) {
    return content;
  }

  const targetLine = parts[partIndex] ?? '';
  const match = TOGGLE_CHECKLIST_LINE_RE.exec(targetLine);
  if (!match) {
    return content;
  }

  const nextMark = match[2] === ' ' ? 'x' : ' ';
  parts[partIndex] = `${match[1]}${nextMark}${match[3]}`;
  return parts.join('');
}
