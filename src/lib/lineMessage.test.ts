import { describe, expect, it } from 'vitest';
import { isLineNoteId, lineNoteId } from '../../functions/lineData.ts';
import { lineBindingKey, lineMessageId } from '../../functions/lineIdentity.ts';
import { convertLineMessage } from './lineMessage';

describe('convertLineMessage', () => {
  it.each([
    ['\r\n  \r  title  \r\n\r line 1 \r\nline 2\r', 'title', '\n line 1 \nline 2\n'],
    ['  one line  ', 'one line', '  one line  '],
    ['\r title \r\n \t\r', 'title', '\n title \n \t\n'],
    ['https://example.test/a', 'https://example.test/a', 'https://example.test/a'],
  ])('converts %j', (text, title, body) => {
    expect(convertLineMessage(text)).toEqual({ title, body });
  });

  it('skips blank messages', () => {
    expect(convertLineMessage('')).toBeNull();
    expect(convertLineMessage(' \r\n\t\u3000')).toBeNull();
  });

  it('preserves the complete normalized message when the title is truncated', () => {
    const title = 'x'.repeat(500);
    expect(convertLineMessage(`${title}\r\nbody`)).toEqual({ title, body: 'body' });
    expect(convertLineMessage(`\r ${title}x \r\nbody`)).toEqual({
      title,
      body: `\n ${title}x \nbody`,
    });
  });

  it('counts UTF-16 code units without splitting surrogate pairs', () => {
    const fits = 'x'.repeat(498) + '🙂';
    const splits = 'x'.repeat(499);
    expect(convertLineMessage(`${fits}\nbody`)).toEqual({ title: fits, body: 'body' });
    expect(convertLineMessage(`${fits}x\nbody`)).toEqual({ title: fits, body: `${fits}x\nbody` });
    expect(convertLineMessage(`${splits}🙂\nbody`)).toEqual({
      title: splits,
      body: `${splits}🙂\nbody`,
    });
  });
});

describe('LINE identity encoding', () => {
  it('hashes an unambiguous UTF-8 JSON array and uses lowercase hex', () => {
    const id = lineMessageId('channel-test', 'message-test');
    expect(id).toBe('c57d70f15eef2a999268df9d4ecd26ca37016db73fa8e55841dcb519ec78d195');
    expect(lineNoteId(id)).toBe(`line_${id}`);
    expect(isLineNoteId(lineNoteId(id))).toBe(true);
    expect(isLineNoteId(lineNoteId(id.toUpperCase()))).toBe(false);
    expect(lineMessageId('a,b', 'c')).toBe('569c363fb7e855f85eeae4e4dc032d1f8d262191b68ade7297566486982b5183');
    expect(lineMessageId('a', 'b,c')).toBe('472ecd0a16762a33c3090345032fcadcfe6b34ee43a5cce5385fef8e72169c92');
    expect(lineMessageId('channel-test', 'メッセージ')).toBe('4549c19be895c2acc5d42da3858227329a99323a53aa5912fdb240dcc0161eda');
    expect(lineBindingKey('channel-test', 'user-test')).toBe('6435ade3370a9bd835c67626c19b6cb0cef875f51b38f2d06cebb53b74540145');
  });
});
