import { describe, expect, it } from 'vitest';
import {
  applyMarkdownToolbarAction,
  continueMarkdownListOnEnter,
  getNoteBodyStats,
} from './editorHelpers';

describe('continueMarkdownListOnEnter', () => {
  it('continues checklist, bullet, and numbered list items', () => {
    expect(continueMarkdownListOnEnter('- [x] 完了タスク', 12, 12)).toEqual({
      value: '- [x] 完了タスク\n- [ ] ',
      selectionStart: 19,
      selectionEnd: 19,
    });

    expect(continueMarkdownListOnEnter('  * 項目A', 7, 7)).toEqual({
      value: '  * 項目A\n  * ',
      selectionStart: 12,
      selectionEnd: 12,
    });

    expect(continueMarkdownListOnEnter('3. 手順', 5, 5)).toEqual({
      value: '3. 手順\n4. ',
      selectionStart: 9,
      selectionEnd: 9,
    });
  });

  it('clears an empty list marker line on Enter', () => {
    expect(continueMarkdownListOnEnter('タイトル\n- [ ] ', 11, 11)).toEqual({
      value: 'タイトル\n',
      selectionStart: 5,
      selectionEnd: 5,
    });

    expect(continueMarkdownListOnEnter('- ', 2, 2)).toEqual({
      value: '',
      selectionStart: 0,
      selectionEnd: 0,
    });

    expect(continueMarkdownListOnEnter('1. ', 3, 3)).toEqual({
      value: '',
      selectionStart: 0,
      selectionEnd: 0,
    });
  });

  it('returns null for non-list lines, non-collapsed selections, or caret before marker end', () => {
    expect(continueMarkdownListOnEnter('通常の文章', 5, 5)).toBeNull();
    expect(continueMarkdownListOnEnter('- 項目', 2, 4)).toBeNull();
    expect(continueMarkdownListOnEnter('- [ ] 項目', 2, 2)).toBeNull();
  });
});

describe('applyMarkdownToolbarAction', () => {
  it('cycles heading level and removes at h4', () => {
    const h2 = applyMarkdownToolbarAction('見出し', 3, 3, 'heading');
    expect(h2).toEqual({ value: '## 見出し', selectionStart: 6, selectionEnd: 6 });

    const h3 = applyMarkdownToolbarAction(h2.value, h2.selectionStart, h2.selectionEnd, 'heading');
    expect(h3).toEqual({ value: '### 見出し', selectionStart: 7, selectionEnd: 7 });

    const h4 = applyMarkdownToolbarAction(h3.value, h3.selectionStart, h3.selectionEnd, 'heading');
    expect(h4).toEqual({ value: '#### 見出し', selectionStart: 8, selectionEnd: 8 });

    const plain = applyMarkdownToolbarAction(h4.value, h4.selectionStart, h4.selectionEnd, 'heading');
    expect(plain).toEqual({ value: '見出し', selectionStart: 3, selectionEnd: 3 });
  });

  it('wraps bold and code with and without selection', () => {
    expect(applyMarkdownToolbarAction('hello world', 6, 11, 'bold')).toEqual({
      value: 'hello **world**',
      selectionStart: 8,
      selectionEnd: 13,
    });
    expect(applyMarkdownToolbarAction('', 0, 0, 'bold')).toEqual({
      value: '**太字**',
      selectionStart: 2,
      selectionEnd: 4,
    });

    expect(applyMarkdownToolbarAction('const x = 1;', 0, 12, 'code')).toEqual({
      value: '`const x = 1;`',
      selectionStart: 1,
      selectionEnd: 13,
    });
    expect(applyMarkdownToolbarAction('a\nb', 0, 3, 'code')).toEqual({
      value: '```\na\nb\n```',
      selectionStart: 4,
      selectionEnd: 7,
    });
    expect(applyMarkdownToolbarAction('', 0, 0, 'code')).toEqual({
      value: '`code`',
      selectionStart: 1,
      selectionEnd: 5,
    });
  });

  it('inserts markdown links smartly for URLs, labels, and empty selections', () => {
    expect(applyMarkdownToolbarAction('https://example.com', 0, 19, 'link')).toEqual({
      value: '[リンク](https://example.com)',
      selectionStart: 1,
      selectionEnd: 4,
    });
    expect(applyMarkdownToolbarAction('公式サイト', 0, 5, 'link')).toEqual({
      value: '[公式サイト](https://)',
      selectionStart: 8,
      selectionEnd: 16,
    });
    expect(applyMarkdownToolbarAction('', 0, 0, 'link')).toEqual({
      value: '[テキスト](https://)',
      selectionStart: 1,
      selectionEnd: 5,
    });
  });

  it('prefixes checklist and bullet markers across single or multiple lines', () => {
    expect(applyMarkdownToolbarAction('牛乳\nパン', 0, 5, 'checklist')).toEqual({
      value: '- [ ] 牛乳\n- [ ] パン',
      selectionStart: 0,
      selectionEnd: 17,
    });
    expect(applyMarkdownToolbarAction('- 牛乳', 4, 4, 'checklist')).toEqual({
      value: '- [ ] 牛乳',
      selectionStart: 8,
      selectionEnd: 8,
    });
    expect(applyMarkdownToolbarAction('項目', 0, 0, 'bullet')).toEqual({
      value: '- 項目',
      selectionStart: 2,
      selectionEnd: 2,
    });
  });
});

describe('getNoteBodyStats', () => {
  it('counts Unicode characters and lines accurately', () => {
    expect(getNoteBodyStats('')).toEqual({ chars: 0, lines: 0 });
    expect(getNoteBodyStats('あいう😀\nえお')).toEqual({ chars: 7, lines: 2 });
  });
});
