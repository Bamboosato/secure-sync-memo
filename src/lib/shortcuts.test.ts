import { describe, expect, it } from 'vitest';
import { type ShortcutContext, type ShortcutKeyInput, matchAppShortcut } from './shortcuts';

const baseContext: ShortcutContext = {
  hasOpenModal: false,
  hasSelection: true,
  isSearchFocused: false,
  hasSearchQuery: false,
};

function makeKey(overrides: Partial<ShortcutKeyInput>): ShortcutKeyInput {
  return {
    key: '',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    ...overrides,
  };
}

describe('matchAppShortcut', () => {
  it('matches Ctrl+S and Cmd+S as save when a note is selected', () => {
    expect(matchAppShortcut(makeKey({ key: 's', ctrlKey: true }), baseContext)).toBe('save');
    expect(matchAppShortcut(makeKey({ key: 'S', metaKey: true }), baseContext)).toBe('save');
    expect(
      matchAppShortcut(makeKey({ key: 's', ctrlKey: true }), {
        ...baseContext,
        hasSelection: false,
      }),
    ).toBeNull();
  });

  it('matches Ctrl+K and Cmd+K as focus-search', () => {
    expect(matchAppShortcut(makeKey({ key: 'k', ctrlKey: true }), baseContext)).toBe(
      'focus-search',
    );
    expect(matchAppShortcut(makeKey({ key: 'K', metaKey: true }), baseContext)).toBe(
      'focus-search',
    );
  });

  it('matches Ctrl+E and Cmd+E as toggle-view-mode only when a note is selected', () => {
    expect(matchAppShortcut(makeKey({ key: 'e', ctrlKey: true }), baseContext)).toBe(
      'toggle-view-mode',
    );
    expect(matchAppShortcut(makeKey({ key: 'E', metaKey: true }), baseContext)).toBe(
      'toggle-view-mode',
    );
    expect(
      matchAppShortcut(makeKey({ key: 'e', ctrlKey: true }), {
        ...baseContext,
        hasSelection: false,
      }),
    ).toBeNull();
  });

  it('matches Alt+N including macOS Option+N dead/tilde characters via code KeyN', () => {
    expect(matchAppShortcut(makeKey({ key: 'n', altKey: true }), baseContext)).toBe('new-note');
    expect(
      matchAppShortcut(makeKey({ key: 'Dead', code: 'KeyN', altKey: true }), baseContext),
    ).toBe('new-note');
    expect(
      matchAppShortcut(makeKey({ key: '˜', code: 'KeyN', altKey: true }), baseContext),
    ).toBe('new-note');
  });

  it('matches Escape as clear-search only when search is focused and non-empty', () => {
    expect(
      matchAppShortcut(makeKey({ key: 'Escape' }), {
        ...baseContext,
        isSearchFocused: true,
        hasSearchQuery: true,
      }),
    ).toBe('clear-search');
    expect(
      matchAppShortcut(makeKey({ key: 'Escape' }), {
        ...baseContext,
        isSearchFocused: true,
        hasSearchQuery: false,
      }),
    ).toBeNull();
    expect(
      matchAppShortcut(makeKey({ key: 'Escape' }), {
        ...baseContext,
        isSearchFocused: false,
        hasSearchQuery: true,
      }),
    ).toBeNull();
  });

  it('ignores shortcuts during IME composition, open modals, or extra modifiers', () => {
    expect(
      matchAppShortcut(makeKey({ key: 'k', ctrlKey: true, isComposing: true }), baseContext),
    ).toBeNull();
    expect(
      matchAppShortcut(makeKey({ key: 'k', ctrlKey: true }), {
        ...baseContext,
        hasOpenModal: true,
      }),
    ).toBeNull();
    expect(
      matchAppShortcut(makeKey({ key: 's', ctrlKey: true, shiftKey: true }), baseContext),
    ).toBeNull();
    expect(
      matchAppShortcut(makeKey({ key: 'k', ctrlKey: true, altKey: true }), baseContext),
    ).toBeNull();
    expect(
      matchAppShortcut(makeKey({ key: 'n', altKey: true, shiftKey: true }), baseContext),
    ).toBeNull();
    expect(
      matchAppShortcut(
        makeKey({ key: 'Escape', shiftKey: true }),
        { ...baseContext, isSearchFocused: true, hasSearchQuery: true },
      ),
    ).toBeNull();
  });

  it('matches ? (when not in editable input) and Ctrl+/ or Cmd+/ as open-help', () => {
    expect(matchAppShortcut(makeKey({ key: '?' }), baseContext)).toBe('open-help');
    expect(matchAppShortcut(makeKey({ key: '?', shiftKey: true }), baseContext)).toBe('open-help');
    expect(
      matchAppShortcut(makeKey({ key: '?' }), { ...baseContext, isEditableFocused: true }),
    ).toBeNull();
    expect(matchAppShortcut(makeKey({ key: '/', ctrlKey: true }), baseContext)).toBe('open-help');
    expect(matchAppShortcut(makeKey({ key: '/', metaKey: true }), baseContext)).toBe('open-help');
    expect(
      matchAppShortcut(makeKey({ key: '/', ctrlKey: true, shiftKey: true }), baseContext),
    ).toBeNull();
  });
});
