import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ToastContainer } from './ToastContainer';
import { UpdateBanner } from './UpdateBanner';

describe('mobile editor action bar overlay offsets', () => {
  it('sets data-has-editor-actionbar="true" on ToastContainer only when enabled', () => {
    const withBar = renderToStaticMarkup(
      <ToastContainer
        toasts={[]}
        suppressForModal={false}
        hasUpdateBanner={false}
        hasEditorActionBar={true}
        onDismiss={() => {}}
      />,
    );
    expect(withBar).toContain('data-has-editor-actionbar="true"');

    const withoutBar = renderToStaticMarkup(
      <ToastContainer
        toasts={[]}
        suppressForModal={false}
        hasUpdateBanner={false}
        onDismiss={() => {}}
      />,
    );
    expect(withoutBar).not.toContain('data-has-editor-actionbar');
  });

  it('sets data-has-editor-actionbar="true" on UpdateBanner only when enabled', () => {
    const withBar = renderToStaticMarkup(
      <UpdateBanner
        visible={true}
        isUpdating={false}
        hasEditorActionBar={true}
        onUpdate={() => {}}
        onDismiss={() => {}}
      />,
    );
    expect(withBar).toContain('data-has-editor-actionbar="true"');

    const withoutBar = renderToStaticMarkup(
      <UpdateBanner
        visible={true}
        isUpdating={false}
        hasEditorActionBar={false}
        onUpdate={() => {}}
        onDismiss={() => {}}
      />,
    );
    expect(withoutBar).not.toContain('data-has-editor-actionbar');
  });
});
