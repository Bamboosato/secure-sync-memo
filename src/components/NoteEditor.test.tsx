import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NoteEditor } from './NoteEditor';

function renderEditor(overrides: Partial<Parameters<typeof NoteEditor>[0]> = {}) {
  return renderToStaticMarkup(
    <NoteEditor
      hasSelection={true}
      noteId="note-2"
      isNewDraft={false}
      isPinned={false}
      isTrashView={false}
      isTrashedNote={false}
      canSplitView={false}
      isMobileViewport={true}
      hasOpenModal={false}
      noteNavigation={{
        currentIndex: 1,
        total: 5,
        hasPrev: true,
        hasNext: true,
      }}
      viewMode="preview"
      title="サンプルメモ"
      tags={[]}
      allTags={[]}
      body="本文テキスト"
      createdAt={null}
      updatedAt={null}
      isDirty={false}
      isSaving={false}
      isDecrypting={false}
      decryptError={null}
      onViewModeChange={() => {}}
      onTitleChange={() => {}}
      onTagsChange={() => {}}
      onBodyChange={() => {}}
      onToggleChecklistLine={() => {}}
      onCopyBody={() => {}}
      onTogglePin={() => {}}
      onSave={() => {}}
      onDeleteRequest={() => {}}
      onRestore={() => {}}
      onPermanentDeleteRequest={() => {}}
      onBackToActiveList={() => {}}
      onBackToList={() => {}}
      onCreateNew={() => {}}
      onNavigateNote={() => {}}
      {...overrides}
    />,
  );
}

describe('NoteEditor mobile note pager & directional preview', () => {
  it('renders mobile pager with position and enabled buttons in preview mode when total > 1', () => {
    const markup = renderEditor();

    expect(markup).toContain('class="editor-meta-bar has-mobile-pager"');
    expect(markup).toContain('class="mobile-note-pager"');
    expect(markup).toContain('2 / 5');
    expect(markup).toContain('class="mobile-note-pager-btn" aria-label="前のメモへ"');
    expect(markup).toContain('class="mobile-note-pager-btn" aria-label="次のメモへ"');
    expect(markup).not.toContain('disabled="" aria-label="前のメモへ"');
    expect(markup).not.toContain('disabled="" aria-label="次のメモへ"');
  });

  it('disables previous button at index 0 and next button at last index', () => {
    const firstMarkup = renderEditor({
      noteNavigation: { currentIndex: 0, total: 5, hasPrev: false, hasNext: true },
    });
    expect(firstMarkup).toContain('1 / 5');
    expect(firstMarkup).toContain('class="mobile-note-pager-btn" disabled="" aria-label="前のメモへ"');
    expect(firstMarkup).toContain('class="mobile-note-pager-btn" aria-label="次のメモへ"');

    const lastMarkup = renderEditor({
      noteNavigation: { currentIndex: 4, total: 5, hasPrev: true, hasNext: false },
    });
    expect(lastMarkup).toContain('5 / 5');
    expect(lastMarkup).toContain('class="mobile-note-pager-btn" aria-label="前のメモへ"');
    expect(lastMarkup).toContain('class="mobile-note-pager-btn" disabled="" aria-label="次のメモへ"');
  });

  it('renders mobile pager for trashed notes (always preview)', () => {
    const markup = renderEditor({
      isTrashView: true,
      isTrashedNote: true,
      viewMode: 'edit',
    });

    expect(markup).toContain('class="mobile-note-pager"');
    expect(markup).toContain('2 / 5');
  });

  it('omits mobile pager in edit mode, new draft, or when total <= 1', () => {
    expect(renderEditor({ viewMode: 'edit' })).not.toContain('class="mobile-note-pager"');
    expect(renderEditor({ isNewDraft: true })).not.toContain('class="mobile-note-pager"');
    expect(
      renderEditor({
        noteNavigation: { currentIndex: 0, total: 1, hasPrev: false, hasNext: false },
      }),
    ).not.toContain('class="mobile-note-pager"');
  });

  it('applies directional slide animation class matching transitionDirection', () => {
    expect(renderEditor({ transitionDirection: 'next', transitionKey: 1 })).toContain(
      'editor-preview-content preview-slide-from-right',
    );
    expect(renderEditor({ transitionDirection: 'prev', transitionKey: 2 })).toContain(
      'editor-preview-content preview-slide-from-left',
    );
  });
});
