import { describe, expect, it } from 'vitest';
import {
  evaluateHorizontalSwipe,
  getNoteNeighbors,
  getSwipeCommitThreshold,
  hasHorizontallyScrollableAncestor,
  isTouchWithinEdgeGuard,
  resolveSwipeAxisLock,
} from './noteSwipe';

describe('getNoteNeighbors', () => {
  const notes = [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }];

  it('returns adjacent notes without wrap-around for middle, first, and last notes', () => {
    expect(getNoteNeighbors(notes, 'n2')).toEqual({
      index: 1,
      total: 3,
      prevNote: { id: 'n1' },
      nextNote: { id: 'n3' },
    });

    expect(getNoteNeighbors(notes, 'n1')).toEqual({
      index: 0,
      total: 3,
      prevNote: null,
      nextNote: { id: 'n2' },
    });

    expect(getNoteNeighbors(notes, 'n3')).toEqual({
      index: 2,
      total: 3,
      prevNote: { id: 'n2' },
      nextNote: null,
    });
  });

  it('returns null neighbors when currentNoteId is missing or not in list', () => {
    expect(getNoteNeighbors(notes, null)).toEqual({
      index: -1,
      total: 3,
      prevNote: null,
      nextNote: null,
    });
    expect(getNoteNeighbors(notes, 'unknown')).toEqual({
      index: -1,
      total: 3,
      prevNote: null,
      nextNote: null,
    });
  });
});

describe('isTouchWithinEdgeGuard', () => {
  it('guards touches near left and right viewport edges', () => {
    expect(isTouchWithinEdgeGuard(0, 390)).toBe(true);
    expect(isTouchWithinEdgeGuard(24, 390)).toBe(true);
    expect(isTouchWithinEdgeGuard(25, 390)).toBe(false);
    expect(isTouchWithinEdgeGuard(365, 390)).toBe(false);
    expect(isTouchWithinEdgeGuard(366, 390)).toBe(true);
    expect(isTouchWithinEdgeGuard(10, 0)).toBe(false);
  });
});

describe('resolveSwipeAxisLock', () => {
  it('stays undecided below slop and locks to horizontal or vertical cleanly', () => {
    expect(resolveSwipeAxisLock(8, 4)).toBe('undecided');
    expect(resolveSwipeAxisLock(-11, 11)).toBe('undecided');
    expect(resolveSwipeAxisLock(-20, 5)).toBe('horizontal');
    expect(resolveSwipeAxisLock(18, 12)).toBe('vertical');
    expect(resolveSwipeAxisLock(4, 15)).toBe('vertical');
  });
});

describe('getSwipeCommitThreshold', () => {
  it('clamps threshold between 52 and 80 based on viewport width', () => {
    expect(getSwipeCommitThreshold(0)).toBe(64);
    expect(getSwipeCommitThreshold(240)).toBe(52);
    expect(getSwipeCommitThreshold(390)).toBe(70);
    expect(getSwipeCommitThreshold(760)).toBe(80);
  });
});

describe('evaluateHorizontalSwipe', () => {
  it('maps right swipe to prev and left swipe to next', () => {
    const right = evaluateHorizontalSwipe({
      dx: 80,
      elapsedMs: 300,
      viewportWidth: 390,
      hasPrev: true,
      hasNext: true,
    });
    expect(right.direction).toBe('prev');
    expect(right.canNavigate).toBe(true);
    expect(right.willCommit).toBe(true);
    expect(right.progress).toBe(1);
    expect(right.visualOffsetPx).toBeGreaterThan(0);

    const left = evaluateHorizontalSwipe({
      dx: -80,
      elapsedMs: 300,
      viewportWidth: 390,
      hasPrev: true,
      hasNext: true,
    });
    expect(left.direction).toBe('next');
    expect(left.canNavigate).toBe(true);
    expect(left.willCommit).toBe(true);
    expect(left.visualOffsetPx).toBeLessThan(0);
  });

  it('commits on a fast short flick above SWIPE_FLICK_MIN_PX', () => {
    const flick = evaluateHorizontalSwipe({
      dx: -42,
      elapsedMs: 60,
      viewportWidth: 390,
      hasPrev: true,
      hasNext: true,
    });
    expect(flick.willCommit).toBe(true);

    const slowShort = evaluateHorizontalSwipe({
      dx: -42,
      elapsedMs: 400,
      viewportWidth: 390,
      hasPrev: true,
      hasNext: true,
    });
    expect(slowShort.willCommit).toBe(false);
  });

  it('never commits and limits visual resistance at list boundaries', () => {
    const atStart = evaluateHorizontalSwipe({
      dx: 120,
      elapsedMs: 100,
      viewportWidth: 390,
      hasPrev: false,
      hasNext: true,
    });
    expect(atStart.canNavigate).toBe(false);
    expect(atStart.willCommit).toBe(false);
    expect(atStart.visualOffsetPx).toBe(12);
  });
});

describe('hasHorizontallyScrollableAncestor', () => {
  it('safely returns false in non-DOM test environments', () => {
    expect(hasHorizontallyScrollableAncestor(null, null)).toBe(false);
  });
});
