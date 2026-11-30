import { describe, expect, it } from 'vitest';
import {
  parseInlineTokens,
  parseMarkdownBlocks,
  toggleMarkdownChecklistLine,
} from './markdown';

describe('parseMarkdownBlocks', () => {
  it('parses checklist items with exact source line indices before regular bullets', () => {
    const md = [
      '# 買い物',
      '- [ ] 牛乳',
      '* [x] パン',
      '  - [X] 卵',
      '- 普通の箇条書き',
    ].join('\n');

    expect(parseMarkdownBlocks(md)).toEqual([
      { type: 'heading', level: 1, text: '買い物' },
      {
        type: 'checklist',
        items: [
          { lineIndex: 1, checked: false, text: '牛乳' },
          { lineIndex: 2, checked: true, text: 'パン' },
          { lineIndex: 3, checked: true, text: '卵' },
        ],
      },
      { type: 'ul', items: ['普通の箇条書き'] },
    ]);
  });

  it('parses ordered lists with starting number and horizontal rules', () => {
    const md = ['3. 手順A', '4. 手順B', '', '---', '', '***'].join('\n');

    expect(parseMarkdownBlocks(md)).toEqual([
      { type: 'ol', start: 3, items: ['手順A', '手順B'] },
      { type: 'hr' },
      { type: 'hr' },
    ]);
  });

  it('parses code blocks with language labels', () => {
    const md = ['```ts', 'const x = 1;', '  console.log(x);', '```'].join('\n');

    expect(parseMarkdownBlocks(md)).toEqual([
      { type: 'code', lang: 'ts', code: 'const x = 1;\n  console.log(x);' },
    ]);
  });

  it('parses GFM tables with alignments and escaped pipes', () => {
    const md = [
      '| 項目 | 状態 | 金額 |',
      '| :--- | :---: | ---: |',
      '| API \\| v2 | 完了 | 1000 |',
      '| メモ | 進行中 |',
    ].join('\n');

    expect(parseMarkdownBlocks(md)).toEqual([
      {
        type: 'table',
        headers: ['項目', '状態', '金額'],
        alignments: ['left', 'center', 'right'],
        rows: [
          ['API | v2', '完了', '1000'],
          ['メモ', '進行中', ''],
        ],
      },
    ]);
  });

  it('splits paragraphs before tables', () => {
    const md = ['説明文', '| A | B |', '| --- | --- |', '| 1 | 2 |'].join('\n');

    expect(parseMarkdownBlocks(md)).toEqual([
      { type: 'paragraph', lines: ['説明文'] },
      {
        type: 'table',
        headers: ['A', 'B'],
        alignments: [null, null],
        rows: [['1', '2']],
      },
    ]);
  });
});

describe('parseInlineTokens', () => {
  it('parses strikethrough, formatting, markdown links, and raw URLs with punctuation trimming', () => {
    const tokens = parseInlineTokens(
      '~~旧仕様~~ **重要** *補足* `code` 参考: https://example.com/a_(b)、[公式](https://example.org/docs) です。',
    );

    expect(tokens).toEqual([
      { type: 'del', value: '旧仕様' },
      { type: 'text', value: ' ' },
      { type: 'strong', value: '重要' },
      { type: 'text', value: ' ' },
      { type: 'em', value: '補足' },
      { type: 'text', value: ' ' },
      { type: 'code', value: 'code' },
      { type: 'text', value: ' 参考: ' },
      { type: 'link', label: 'https://example.com/a_(b)', href: 'https://example.com/a_(b)' },
      { type: 'text', value: '、' },
      { type: 'link', label: '公式', href: 'https://example.org/docs' },
      { type: 'text', value: ' です。' },
    ]);
  });

  it('trims unbalanced closing parens on raw URLs and rejects javascript: links', () => {
    expect(parseInlineTokens('(https://example.com/test).')).toEqual([
      { type: 'text', value: '(' },
      { type: 'link', label: 'https://example.com/test', href: 'https://example.com/test' },
      { type: 'text', value: ').' },
    ]);

    expect(parseInlineTokens('[xss](javascript:alert(1))')).toEqual([
      { type: 'text', value: '[xss](javascript:alert(1))' },
    ]);
  });
});

describe('toggleMarkdownChecklistLine', () => {
  it('toggles checked state while preserving indentation and CRLF line endings', () => {
    const crlf = 'メモ\r\n  - [ ] タスク1\r\n  - [X] タスク2\r\n';
    const once = toggleMarkdownChecklistLine(crlf, 1);
    expect(once).toBe('メモ\r\n  - [x] タスク1\r\n  - [X] タスク2\r\n');

    const twice = toggleMarkdownChecklistLine(once, 2);
    expect(twice).toBe('メモ\r\n  - [x] タスク1\r\n  - [ ] タスク2\r\n');
  });

  it('does not modify lines inside code fences or out-of-range indices', () => {
    const md = ['```md', '- [ ] code sample', '```', '- [ ] real task'].join('\n');

    expect(toggleMarkdownChecklistLine(md, 1)).toBe(md);
    expect(toggleMarkdownChecklistLine(md, -1)).toBe(md);
    expect(toggleMarkdownChecklistLine(md, 99)).toBe(md);
    expect(toggleMarkdownChecklistLine(md, 3)).toBe(
      ['```md', '- [ ] code sample', '```', '- [x] real task'].join('\n'),
    );
  });
});
