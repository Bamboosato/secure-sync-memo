import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LineIntegrationSettings } from './LineIntegrationSettings';

vi.mock('../lib/firebase', () => ({ app: {}, auth: {}, db: {}, useLocalEmulators: false }));

function renderSettings(
  status: ComponentProps<typeof LineIntegrationSettings>['integration']['status'],
  launch?: { token: string | null },
) {
  return renderToStaticMarkup(
    <LineIntegrationSettings
      uid="synthetic-owner"
      dek={{} as CryptoKey}
      isOnline
      integration={{ status, inboxIds: [], issue: null, lastCount: 0, notesChanged() {}, stop() {} }}
      launch={launch}
    />,
  );
}

describe('LINE settings', () => {
  it.each(['unset', 'unlinked'] as const)('omits the account link and start command in the %s state', (status) => {
    const markup = renderSettings(status);
    expect(markup).toContain(status === 'unset' ? '未設定' : '解除済み');
    expect(markup).not.toContain('LINE公式アカウント');
    expect(markup).not.toContain('連携開始');
    expect(markup).not.toContain('<a');
  });

  it('shows consent for a link and keeps unlink available to linked users', () => {
    const consent = renderSettings('unset', { token: 'fixture' });
    expect(consent).toContain('LINEの確認画面へ');
    expect(consent).toContain('機密情報を含めないでください');
    expect(renderSettings('unset', { token: null })).toContain('連携リンクが無効です');
    expect(renderSettings('linked')).toContain('LINE連携を解除');
  });
});
