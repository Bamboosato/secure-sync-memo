import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';

describe('ConfirmDialog', () => {
  it('renders a standard two-button footer by default', () => {
    const markup = renderToStaticMarkup(
      <ConfirmDialog
        open={false}
        title="削除確認"
        message="削除しますか？"
        confirmLabel="削除"
        onConfirm={() => {}}
        onClose={() => {}}
      />,
    );

    expect(markup).toContain('class="dialog-footer"');
    expect(markup).not.toContain('dialog-footer-triple');
    expect(markup).not.toContain('value="secondary"');
    expect(markup).toContain('キャンセル');
    expect(markup).toContain('削除');
  });

  it('renders a three-button footer when secondaryActionLabel is provided', () => {
    const markup = renderToStaticMarkup(
      <ConfirmDialog
        open={false}
        title="未保存の変更があります"
        message="未保存の変更があります。一覧に戻る前に保存しますか？"
        cancelLabel="編集を続ける"
        secondaryActionLabel="破棄して一覧へ"
        secondaryActionTone="danger-outline"
        onSecondaryAction={() => {}}
        confirmLabel="保存して一覧へ"
        tone="primary"
        onConfirm={() => {}}
        onClose={() => {}}
      />,
    );

    expect(markup).toContain('dialog-footer dialog-footer-triple');
    expect(markup).toContain('編集を続ける');
    expect(markup).toContain('value="secondary"');
    expect(markup).toContain('btn-danger-outline');
    expect(markup).toContain('破棄して一覧へ');
    expect(markup).toContain('btn-primary');
    expect(markup).toContain('保存して一覧へ');
  });
});
