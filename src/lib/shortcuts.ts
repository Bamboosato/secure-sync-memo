export type AppShortcutAction =
  | 'save'
  | 'focus-search'
  | 'toggle-view-mode'
  | 'new-note'
  | 'clear-search'
  | 'open-help';

export interface ShortcutKeyInput {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
}

export interface ShortcutContext {
  hasOpenModal: boolean;
  hasSelection: boolean;
  isSearchFocused: boolean;
  hasSearchQuery: boolean;
  isEditableFocused?: boolean;
}

export function matchAppShortcut(
  event: ShortcutKeyInput,
  ctx: ShortcutContext,
): AppShortcutAction | null {
  if (event.isComposing || ctx.hasOpenModal) {
    return null;
  }

  const primaryMod = event.ctrlKey || event.metaKey;
  const lowerKey = event.key.toLowerCase();

  if (primaryMod && !event.altKey && !event.shiftKey) {
    if (lowerKey === 's') {
      return ctx.hasSelection ? 'save' : null;
    }
    if (lowerKey === 'k') {
      return 'focus-search';
    }
    if (lowerKey === 'e') {
      return ctx.hasSelection ? 'toggle-view-mode' : null;
    }
    if (event.key === '/') {
      return 'open-help';
    }
  }

  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.key === '?' &&
    !ctx.isEditableFocused
  ) {
    return 'open-help';
  }

  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    if (event.code === 'KeyN' || lowerKey === 'n') {
      return 'new-note';
    }
  }

  if (
    event.key === 'Escape' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  ) {
    return ctx.isSearchFocused && ctx.hasSearchQuery ? 'clear-search' : null;
  }

  return null;
}
