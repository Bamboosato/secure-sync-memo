export type NoteSwipeDirection = 'prev' | 'next';
export type SwipeAxisLock = 'undecided' | 'horizontal' | 'vertical';

export interface NoteNeighbors<T extends { id: string }> {
  index: number;
  total: number;
  prevNote: T | null;
  nextNote: T | null;
}

export interface SwipeEvaluation {
  direction: NoteSwipeDirection;
  progress: number;
  canNavigate: boolean;
  willCommit: boolean;
  visualOffsetPx: number;
}

export const SWIPE_EDGE_GUARD_PX = 24;
export const SWIPE_LOCK_SLOP_PX = 12;
export const SWIPE_AXIS_RATIO = 1.5;
export const SWIPE_FLICK_MIN_PX = 36;
export const SWIPE_FLICK_VELOCITY_PX_PER_MS = 0.45;

export function getNoteNeighbors<T extends { id: string }>(
  orderedNotes: readonly T[],
  currentNoteId: string | null,
): NoteNeighbors<T> {
  if (!currentNoteId) {
    return {
      index: -1,
      total: orderedNotes.length,
      prevNote: null,
      nextNote: null,
    };
  }

  const index = orderedNotes.findIndex((note) => note.id === currentNoteId);
  if (index < 0) {
    return {
      index: -1,
      total: orderedNotes.length,
      prevNote: null,
      nextNote: null,
    };
  }

  return {
    index,
    total: orderedNotes.length,
    prevNote: index > 0 ? orderedNotes[index - 1] ?? null : null,
    nextNote: index < orderedNotes.length - 1 ? orderedNotes[index + 1] ?? null : null,
  };
}

export function isTouchWithinEdgeGuard(
  clientX: number,
  viewportWidth: number,
  edgeGuardPx: number = SWIPE_EDGE_GUARD_PX,
): boolean {
  if (viewportWidth <= 0) {
    return false;
  }
  return clientX <= edgeGuardPx || clientX >= viewportWidth - edgeGuardPx;
}

export function resolveSwipeAxisLock(
  dx: number,
  dy: number,
  slopPx: number = SWIPE_LOCK_SLOP_PX,
  axisRatio: number = SWIPE_AXIS_RATIO,
): SwipeAxisLock {
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (absDx < slopPx && absDy < slopPx) {
    return 'undecided';
  }
  if (absDx >= slopPx && absDx > absDy * axisRatio) {
    return 'horizontal';
  }
  return 'vertical';
}

export function getSwipeCommitThreshold(viewportWidth: number): number {
  if (viewportWidth <= 0) {
    return 64;
  }
  return Math.max(52, Math.min(80, Math.round(viewportWidth * 0.18)));
}

export function evaluateHorizontalSwipe({
  dx,
  elapsedMs,
  viewportWidth,
  hasPrev,
  hasNext,
}: {
  dx: number;
  elapsedMs: number;
  viewportWidth: number;
  hasPrev: boolean;
  hasNext: boolean;
}): SwipeEvaluation {
  const direction: NoteSwipeDirection = dx > 0 ? 'prev' : 'next';
  const canNavigate = direction === 'prev' ? hasPrev : hasNext;
  const threshold = getSwipeCommitThreshold(viewportWidth);
  const absDx = Math.abs(dx);
  const progress = Math.min(1, absDx / threshold);
  const velocity = elapsedMs > 0 ? absDx / elapsedMs : 0;
  const willCommit =
    canNavigate &&
    (absDx >= threshold ||
      (absDx >= SWIPE_FLICK_MIN_PX && velocity >= SWIPE_FLICK_VELOCITY_PX_PER_MS));

  const maxPx = canNavigate ? 36 : 12;
  const factor = canNavigate ? 0.28 : 0.12;
  const signedOffset = Math.sign(dx) * Math.round(Math.min(maxPx, absDx * factor));
  const visualOffsetPx = signedOffset === 0 ? 0 : signedOffset;

  return {
    direction,
    progress,
    canNavigate,
    willCommit,
    visualOffsetPx,
  };
}

export function hasHorizontallyScrollableAncestor(
  startTarget: EventTarget | null,
  boundaryEl: Element | null,
): boolean {
  if (typeof Element === 'undefined' || typeof getComputedStyle !== 'function') {
    return false;
  }
  if (!(startTarget instanceof Element)) {
    return false;
  }

  let current: Element | null = startTarget;
  while (current && current !== boundaryEl) {
    if (
      typeof HTMLElement !== 'undefined' &&
      current instanceof HTMLElement &&
      current.scrollWidth > current.clientWidth + 1
    ) {
      const overflowX = getComputedStyle(current).overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll' || overflowX === 'overlay') {
        return true;
      }
    }
    current = current.parentElement;
  }
  return false;
}
