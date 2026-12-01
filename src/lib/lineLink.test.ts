import { describe, expect, it, vi } from 'vitest';
import { lineOfficialAccountUrl, readLineLaunch } from './lineLink';

vi.mock('./firebase', () => ({ app: {}, auth: {}, db: {}, useLocalEmulators: false }));

describe('LINE launch and account links', () => {
  it('accepts a single fragment token only on the link entry route', () => {
    expect(readLineLaunch('/line-link', '#lineLinkToken=test%2Btoken')).toEqual({ token: 'test+token' });
    expect(readLineLaunch('/line-link/', '#lineLinkToken=fixture')).toEqual({ token: 'fixture' });
    expect(readLineLaunch('/line-link', '#lineLinkToken=one&lineLinkToken=two')).toEqual({ token: null });
    expect(readLineLaunch('/line-link', '#lineLinkToken=with+space')).toEqual({ token: null });
    expect(readLineLaunch('/', '#lineLinkToken=fixture')).toBeNull();
  });

  it('accepts only expected HTTPS origins for the official account', () => {
    expect(lineOfficialAccountUrl('https://lin.ee/fixture')).toBe('https://lin.ee/fixture');
    expect(lineOfficialAccountUrl('https://line.me.example.test/fixture')).toBeNull();
    expect(lineOfficialAccountUrl('http://line.me/fixture')).toBeNull();
    expect(lineOfficialAccountUrl('https://user@line.me/fixture')).toBeNull();
  });
});
