import { describe, expect, it } from 'vitest';
import {
  buildCleanedLaunchUrl,
  parseLaunchIntentFromSearch,
} from './launchParams';

describe('parseLaunchIntentFromSearch', () => {
  it('parses ?action=new shortcut intent', () => {
    expect(parseLaunchIntentFromSearch('?action=new')).toEqual({ type: 'new' });
    expect(parseLaunchIntentFromSearch('?action=other')).toBeNull();
    expect(parseLaunchIntentFromSearch('')).toBeNull();
  });

  it('parses Web Share Target params and avoids duplicating URL already inside text', () => {
    expect(
      parseLaunchIntentFromSearch(
        '?share_title=%E8%A8%98%E4%BA%8B&share_text=%E3%83%A1%E3%83%A2&share_url=https%3A%2F%2Fexample.com',
      ),
    ).toEqual({
      type: 'share',
      title: '記事',
      body: 'メモ\n\nhttps://example.com',
    });

    expect(
      parseLaunchIntentFromSearch(
        '?share_text=Check+https%3A%2F%2Fexample.com%2Fpost&share_url=https%3A%2F%2Fexample.com%2Fpost',
      ),
    ).toEqual({
      type: 'share',
      title: '',
      body: 'Check https://example.com/post',
    });

    expect(parseLaunchIntentFromSearch('?share_url=https%3A%2F%2Fexample.com')).toEqual({
      type: 'share',
      title: '',
      body: 'https://example.com',
    });

    const longTitle = 'a'.repeat(600);
    expect(parseLaunchIntentFromSearch(`?share_title=${longTitle}`)).toEqual({
      type: 'share',
      title: 'a'.repeat(500),
      body: '',
    });
  });

  it('ignores whitespace-only share params and falls back cleanly', () => {
    expect(parseLaunchIntentFromSearch('?share_title=+++&share_text=++')).toBeNull();
    expect(
      parseLaunchIntentFromSearch('?action=new&share_title=+++'),
    ).toEqual({ type: 'new' });
  });
});

describe('buildCleanedLaunchUrl', () => {
  it('strips only launch params while preserving unrelated query params and hash', () => {
    expect(
      buildCleanedLaunchUrl({
        pathname: '/',
        search: '?action=new&foo=bar',
        hash: '#sec',
      }),
    ).toBe('/?foo=bar#sec');

    expect(
      buildCleanedLaunchUrl({
        pathname: '/',
        search: '?share_title=a&share_text=b&share_url=https%3A%2F%2Fexample.com',
        hash: '',
      }),
    ).toBe('/');
  });

  it('returns null when no launch params are present', () => {
    expect(
      buildCleanedLaunchUrl({
        pathname: '/',
        search: '?foo=bar',
        hash: '',
      }),
    ).toBeNull();
  });
});
