import { describe, expect, it } from 'vitest';
import {
  type DraftSnapshot,
  EMPTY_DRAFT_SNAPSHOT,
  areTagsEqual,
  hasDraftChanges,
} from './draftState';

describe('areTagsEqual', () => {
  it('compares tag arrays by length and order', () => {
    expect(areTagsEqual([], [])).toBe(true);
    expect(areTagsEqual(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(areTagsEqual(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(areTagsEqual(['a'], ['a', 'b'])).toBe(false);
  });
});

describe('hasDraftChanges', () => {
  it('returns false for an untouched empty new draft', () => {
    expect(
      hasDraftChanges({
        isNewDraft: true,
        baseline: EMPTY_DRAFT_SNAPSHOT,
        draft: EMPTY_DRAFT_SNAPSHOT,
      }),
    ).toBe(false);
  });

  it('returns true for a new draft with initial title or body (e.g. PWA share target)', () => {
    expect(
      hasDraftChanges({
        isNewDraft: true,
        baseline: EMPTY_DRAFT_SNAPSHOT,
        draft: { ...EMPTY_DRAFT_SNAPSHOT, title: '共有メモ' },
      }),
    ).toBe(true);
    expect(
      hasDraftChanges({
        isNewDraft: true,
        baseline: EMPTY_DRAFT_SNAPSHOT,
        draft: { ...EMPTY_DRAFT_SNAPSHOT, body: '共有された本文' },
      }),
    ).toBe(true);
  });

  it('returns false when a new draft is edited and then cleared back to empty', () => {
    expect(
      hasDraftChanges({
        isNewDraft: true,
        baseline: EMPTY_DRAFT_SNAPSHOT,
        draft: { title: '', tags: [], body: '', isPinned: false },
      }),
    ).toBe(false);
  });

  it('tracks pin state on a new draft', () => {
    expect(
      hasDraftChanges({
        isNewDraft: true,
        baseline: EMPTY_DRAFT_SNAPSHOT,
        draft: { ...EMPTY_DRAFT_SNAPSHOT, isPinned: true },
      }),
    ).toBe(true);
    expect(
      hasDraftChanges({
        isNewDraft: true,
        baseline: EMPTY_DRAFT_SNAPSHOT,
        draft: { ...EMPTY_DRAFT_SNAPSHOT, isPinned: false },
      }),
    ).toBe(false);
  });

  it('returns false for an unchanged saved note', () => {
    const baseline: DraftSnapshot = {
      title: '買い物リスト',
      tags: ['生活'],
      body: '- 牛乳',
      isPinned: false,
    };
    expect(
      hasDraftChanges({
        isNewDraft: false,
        baseline,
        draft: { title: '買い物リスト', tags: ['生活'], body: '- 牛乳', isPinned: false },
      }),
    ).toBe(false);
  });

  it('detects title, body, or tag edits on a saved note', () => {
    const baseline: DraftSnapshot = {
      title: '買い物リスト',
      tags: ['生活'],
      body: '- 牛乳',
      isPinned: false,
    };
    expect(
      hasDraftChanges({
        isNewDraft: false,
        baseline,
        draft: { ...baseline, title: '買い物リスト2' },
      }),
    ).toBe(true);
    expect(
      hasDraftChanges({
        isNewDraft: false,
        baseline,
        draft: { ...baseline, body: '- 牛乳\n- パン' },
      }),
    ).toBe(true);
    expect(
      hasDraftChanges({
        isNewDraft: false,
        baseline,
        draft: { ...baseline, tags: ['生活', 'メモ'] },
      }),
    ).toBe(true);
  });

  it('returns false when edits on a saved note are reverted back to baseline', () => {
    const baseline: DraftSnapshot = {
      title: 'タイトル',
      tags: ['tag1'],
      body: '本文',
      isPinned: false,
    };
    expect(
      hasDraftChanges({
        isNewDraft: false,
        baseline,
        draft: { title: 'タイトル', tags: ['tag1'], body: '本文', isPinned: false },
      }),
    ).toBe(false);
  });

  it('ignores isPinned differences on saved notes because pin toggles persist immediately', () => {
    const baseline: DraftSnapshot = {
      title: 'タイトル',
      tags: [],
      body: '本文',
      isPinned: false,
    };
    expect(
      hasDraftChanges({
        isNewDraft: false,
        baseline,
        draft: { ...baseline, isPinned: true },
      }),
    ).toBe(false);
  });

  it('returns true as a safe fallback when baseline is null for a saved note', () => {
    expect(
      hasDraftChanges({
        isNewDraft: false,
        baseline: null,
        draft: EMPTY_DRAFT_SNAPSHOT,
      }),
    ).toBe(true);
  });
});
