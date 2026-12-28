import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HelpDialog } from './HelpDialog';

describe('HelpDialog', () => {
  it('renders heading, keyboard shortcuts with kbd elements, and close button', () => {
    const markup = renderToStaticMarkup(<HelpDialog open={true} onClose={() => {}} />);

    expect(markup).toContain('操作・ショートカット');
    expect(markup).toContain('aria-label="ヘルプを閉じる"');
    expect(markup).toContain('<kbd class="kbd-key">');
    expect(markup).toContain('メモを暗号化・保存');
    expect(markup).toContain('プレビュー / 編集を切り替え');
    expect(markup).toContain('検索欄へフォーカス');
    expect(markup).toContain('新規メモを作成');
    expect(markup).toContain('エリア内でメモを並び替え');
    expect(markup).toContain('操作ガイド');
  });
});
