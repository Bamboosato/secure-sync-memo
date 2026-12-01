import { describe, expect, it, vi } from 'vitest';
import { readLineLaunch } from './lineLink';

vi.mock('./firebase', () => ({ app: {}, auth: {}, db: {}, useLocalEmulators: false }));

describe('LINE launch link', () => {
  it('accepts a single fragment token only on the link entry route', () => {
    expect(readLineLaunch('/line-link', '#lineLinkToken=test%2Btoken')).toEqual({ token: 'test+token' });
    expect(readLineLaunch('/line-link/', '#lineLinkToken=fixture')).toEqual({ token: 'fixture' });
    expect(readLineLaunch('/line-link', '#lineLinkToken=one&lineLinkToken=two')).toEqual({ token: null });
    expect(readLineLaunch('/line-link', '#lineLinkToken=with+space')).toEqual({ token: null });
    expect(readLineLaunch('/', '#lineLinkToken=fixture')).toBeNull();
  });
});
