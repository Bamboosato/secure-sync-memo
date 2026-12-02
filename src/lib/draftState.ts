export interface DraftSnapshot {
  title: string;
  tags: readonly string[];
  body: string;
  isPinned: boolean;
}

export const EMPTY_DRAFT_SNAPSHOT: DraftSnapshot = {
  title: '',
  tags: [],
  body: '',
  isPinned: false,
};

export function areTagsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((tag, index) => tag === b[index]);
}

export function hasDraftChanges({
  isNewDraft,
  baseline,
  draft,
}: {
  isNewDraft: boolean;
  baseline: DraftSnapshot | null;
  draft: DraftSnapshot;
}): boolean {
  if (isNewDraft) {
    return (
      draft.title !== EMPTY_DRAFT_SNAPSHOT.title ||
      draft.body !== EMPTY_DRAFT_SNAPSHOT.body ||
      !areTagsEqual(draft.tags, EMPTY_DRAFT_SNAPSHOT.tags) ||
      draft.isPinned !== EMPTY_DRAFT_SNAPSHOT.isPinned
    );
  }

  if (!baseline) {
    return true;
  }

  return (
    draft.title !== baseline.title ||
    draft.body !== baseline.body ||
    !areTagsEqual(draft.tags, baseline.tags)
  );
}
