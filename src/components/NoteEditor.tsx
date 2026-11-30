import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Timestamp } from 'firebase/firestore';
import {
  ArrowLeft,
  Bold,
  CheckSquare,
  Code,
  Columns2,
  Copy,
  Eye,
  Heading2,
  Link2,
  List,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Save,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  type MarkdownToolbarAction,
  applyMarkdownToolbarAction,
  attachToolbarRovingFocusFallback,
  continueMarkdownListOnEnter,
  getNoteBodyStats,
} from '../lib/editorHelpers';
import { MarkdownPreview } from './MarkdownPreview';

export type EditorViewMode = 'preview' | 'split' | 'edit';

interface NoteEditorProps {
  hasSelection: boolean;
  noteId: string | null;
  isNewDraft: boolean;
  isPinned: boolean;
  isTrashView: boolean;
  isTrashedNote: boolean;
  canSplitView: boolean;
  viewMode: EditorViewMode;
  title: string;
  tags: string[];
  allTags: string[];
  body: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  isDirty: boolean;
  isSaving: boolean;
  isDecrypting: boolean;
  decryptError: string | null;
  onViewModeChange: (mode: EditorViewMode) => void;
  onTitleChange: (value: string) => void;
  onTagsChange: (tags: string[]) => void;
  onBodyChange: (value: string) => void;
  onToggleChecklistLine: (lineIndex: number) => void;
  onCopyBody: () => void;
  onTogglePin: () => void;
  onSave: () => void;
  onDeleteRequest: () => void;
  onRestore: () => void;
  onPermanentDeleteRequest: () => void;
  onBackToActiveList: () => void;
  onBackToList: () => void;
  onCreateNew: () => void;
}

function formatMetaTimestamp(ts: Timestamp | null): string | null {
  if (!ts) return null;
  return new Intl.DateTimeFormat('ja-JP', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(ts.toDate());
}

export function NoteEditor({
  hasSelection,
  noteId: _noteId,
  isNewDraft,
  isPinned,
  isTrashView,
  isTrashedNote,
  canSplitView,
  viewMode,
  title,
  tags,
  allTags,
  body,
  createdAt,
  updatedAt,
  isDirty,
  isSaving,
  isDecrypting,
  decryptError,
  onViewModeChange,
  onTitleChange,
  onTagsChange,
  onBodyChange,
  onToggleChecklistLine,
  onCopyBody,
  onTogglePin,
  onSave,
  onDeleteRequest,
  onRestore,
  onPermanentDeleteRequest,
  onBackToActiveList,
  onBackToList,
  onCreateNew,
}: NoteEditorProps) {
  const [tagDraft, setTagDraft] = useState('');
  const [tagInputFocused, setTagInputFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const textareaId = useId();

  const effectiveViewMode: EditorViewMode = isTrashedNote
    ? 'preview'
    : !canSplitView && viewMode === 'split'
      ? 'edit'
      : viewMode;

  const isEditingLayout =
    hasSelection && !isTrashedNote && effectiveViewMode !== 'preview' && !isDecrypting;

  useEffect(() => {
    if (!isEditingLayout || !toolbarRef.current) {
      return;
    }
    return attachToolbarRovingFocusFallback(toolbarRef.current);
  }, [isEditingLayout]);

  const tagSuggestions = useMemo(() => {
    const query = tagDraft.trim().toLowerCase();
    return allTags
      .filter((tag) => !tags.includes(tag) && (!query || tag.toLowerCase().includes(query)))
      .slice(0, 12);
  }, [allTags, tags, tagDraft]);

  const bodyStats = useMemo(() => getNoteBodyStats(body), [body]);
  const formattedUpdated = useMemo(() => formatMetaTimestamp(updatedAt), [updatedAt]);
  const formattedCreated = useMemo(() => formatMetaTimestamp(createdAt), [createdAt]);

  const addTag = () => {
    const trimmed = tagDraft.trim().slice(0, 64);
    if (!trimmed) return;
    if (!tags.includes(trimmed) && tags.length < 20) {
      onTagsChange([...tags, trimmed]);
    }
    setTagDraft('');
  };

  const addSuggestedTag = (tag: string) => {
    if (!tags.includes(tag) && tags.length < 20) {
      onTagsChange([...tags, tag]);
    }
    setTagDraft('');
  };

  const handleTagKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag();
    }
  };

  const handleToolbarAction = (action: MarkdownToolbarAction) => {
    const el = textareaRef.current;
    if (!el) return;
    const result = applyMarkdownToolbarAction(
      body,
      el.selectionStart,
      el.selectionEnd,
      action,
    );
    onBodyChange(result.value);
    window.requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus({ preventScroll: true });
      target.setSelectionRange(result.selectionStart, result.selectionEnd);
    });
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      e.key !== 'Enter' ||
      e.nativeEvent.isComposing ||
      e.shiftKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey
    ) {
      return;
    }

    const el = e.currentTarget;
    const result = continueMarkdownListOnEnter(body, el.selectionStart, el.selectionEnd);
    if (!result) return;

    e.preventDefault();
    onBodyChange(result.value);
    window.requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.setSelectionRange(result.selectionStart, result.selectionEnd);
    });
  };

  if (!hasSelection) {
    return (
      <section className="editor-pane" aria-label="メモ詳細">
        <div className="editor-empty">
          {isTrashView ? (
            <>
              <p>ゴミ箱のメモを選択すると内容を確認・復元できます。</p>
              <button type="button" className="btn btn-secondary" onClick={onBackToActiveList}>
                <ArrowLeft size={16} aria-hidden="true" />
                <span>通常メモに戻る</span>
              </button>
            </>
          ) : (
            <>
              <p>左の一覧からメモを選択するか、新しく作成してください。</p>
              <button type="button" className="btn btn-primary" onClick={onCreateNew}>
                <Plus size={18} aria-hidden="true" />
                <span>新規メモを作成</span>
              </button>
            </>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="editor-pane" aria-label={isTrashedNote ? 'ゴミ箱メモ閲覧' : 'メモ編集'}>
      <div className="editor-topbar">
        <button
          type="button"
          className="btn btn-secondary mobile-only"
          onClick={onBackToList}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>一覧</span>
        </button>

        {isTrashedNote ? (
          <span className="trash-readonly-badge">
            <Trash2 size={14} aria-hidden="true" />
            <span>ゴミ箱のメモ（閲覧専用）</span>
          </span>
        ) : (
          <div className="editor-tabs" role="tablist" aria-label="表示切り替え">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveViewMode === 'preview'}
              className={`editor-tab ${effectiveViewMode === 'preview' ? 'active' : ''}`}
              onClick={() => onViewModeChange('preview')}
              title="プレビュー (Ctrl / Cmd + E)"
            >
              <Eye size={14} aria-hidden="true" />
              <span>プレビュー</span>
            </button>
            {canSplitView && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveViewMode === 'split'}
                className={`editor-tab ${effectiveViewMode === 'split' ? 'active' : ''}`}
                onClick={() => onViewModeChange('split')}
                title="編集とプレビューを横並び表示"
              >
                <Columns2 size={14} aria-hidden="true" />
                <span>分割</span>
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={effectiveViewMode === 'edit'}
              className={`editor-tab ${effectiveViewMode === 'edit' ? 'active' : ''}`}
              onClick={() => onViewModeChange('edit')}
              title="編集 (Ctrl / Cmd + E)"
            >
              <Pencil size={14} aria-hidden="true" />
              <span>編集</span>
            </button>
          </div>
        )}

        <div className="editor-topbar-actions">
          <button
            type="button"
            className="btn btn-secondary btn-topbar-compact"
            onClick={onCopyBody}
            disabled={!body || isDecrypting}
            aria-label="本文をコピー"
            title="本文をコピー"
          >
            <Copy size={15} aria-hidden="true" />
            <span className="topbar-btn-label">コピー</span>
          </button>

          {!isTrashedNote && (
            <>
              <button
                type="button"
                className={`btn btn-secondary btn-pin-toggle btn-topbar-compact ${isPinned ? 'active' : ''}`}
                aria-pressed={isPinned}
                onClick={onTogglePin}
                disabled={isSaving}
                aria-label={isPinned ? 'ピン止めを解除' : 'このメモをピン止め'}
                title={isPinned ? 'ピン止めを解除' : 'このメモをピン止め'}
              >
                <Pin size={15} aria-hidden="true" className={isPinned ? 'pin-icon-filled' : undefined} />
                <span className="topbar-btn-label">{isPinned ? 'ピン止め中' : 'ピン止め'}</span>
              </button>

              <span className="hint editor-shortcut-hint" style={{ fontSize: '0.75rem' }}>
                Ctrl / Cmd + S 保存・E 切替・K 検索
              </span>
            </>
          )}
        </div>
      </div>

      <div className="editor-body-wrap">
        {decryptError && (
          <div className="alert alert-error" role="alert">
            <span>{decryptError}</span>
          </div>
        )}

        {isTrashedNote && (
          <div className="alert alert-warn" role="note">
            <span>このメモはゴミ箱にあります。編集するには元の場所へ復元してください。</span>
          </div>
        )}

        {effectiveViewMode === 'preview' ? (
          <>
            <h1 className="editor-title-readonly">{title || '無題のメモ'}</h1>

            {tags.length > 0 && (
              <div className="editor-tags-bar editor-tags-readonly" aria-label="タグ">
                <Tag size={15} aria-hidden="true" style={{ color: 'var(--text-secondary)' }} />
                {tags.map((tag) => (
                  <span key={tag} className="tag-chip">
                    #{tag}
                  </span>
                ))}
              </div>
            )}

            {isDecrypting ? (
              <div className="editor-empty">
                <p>メモ本文を復号中...</p>
              </div>
            ) : (
              <MarkdownPreview
                content={body}
                interactiveChecklist={!isTrashedNote && !isDecrypting && !decryptError}
                onToggleChecklistLine={onToggleChecklistLine}
              />
            )}
          </>
        ) : (
          <>
            <input
              type="text"
              className="editor-title-input"
              placeholder="タイトル（一覧検索用に平文保存されます）"
              aria-label="メモのタイトル"
              maxLength={500}
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
            />

            <div className="editor-tags-bar" aria-label="タグ">
              <Tag size={15} aria-hidden="true" style={{ color: 'var(--text-secondary)' }} />
              {tags.map((tag) => (
                <span key={tag} className="tag-chip">
                  <span>#{tag}</span>
                  <button
                    type="button"
                    style={{
                      border: 'none',
                      background: 'transparent',
                      padding: 0,
                      display: 'inline-flex',
                    }}
                    onClick={() => onTagsChange(tags.filter((t) => t !== tag))}
                    aria-label={`タグ ${tag} を削除`}
                  >
                    <X size={13} />
                  </button>
                </span>
              ))}
              {tags.length < 20 && (
                <input
                  type="text"
                  className="text-input tag-add-input"
                  placeholder="タグを追加 (Enter)"
                  aria-label="タグを追加"
                  maxLength={64}
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={handleTagKeyDown}
                  onFocus={() => setTagInputFocused(true)}
                  onBlur={() => {
                    setTagInputFocused(false);
                    addTag();
                  }}
                />
              )}
            </div>

            {(tagInputFocused || tagDraft.trim() !== '') &&
              tags.length < 20 &&
              tagSuggestions.length > 0 && (
                <div className="tag-suggestions-row" role="group" aria-label="既存タグの候補">
                  <span className="hint" style={{ fontSize: '0.75rem' }}>
                    候補:
                  </span>
                  {tagSuggestions.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="tag-suggestion-chip"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => addSuggestedTag(tag)}
                    >
                      + #{tag}
                    </button>
                  ))}
                </div>
              )}

            {isDecrypting ? (
              <div className="editor-empty">
                <p>メモ本文を復号中...</p>
              </div>
            ) : (
              <>
                <div
                  ref={toolbarRef}
                  role="toolbar"
                  aria-label="Markdown 入力補助"
                  aria-controls={textareaId}
                  className="md-toolbar"
                  {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
                >
                  <div role="group" aria-label="見出しと装飾" className="md-toolbar-group">
                    <button
                      type="button"
                      className="md-toolbar-btn"
                      aria-label="見出しを切り替え"
                      title="見出し (##)"
                      onClick={() => handleToolbarAction('heading')}
                    >
                      <Heading2 size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="md-toolbar-btn"
                      aria-label="太字"
                      title="太字 (**text**)"
                      onClick={() => handleToolbarAction('bold')}
                    >
                      <Bold size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="md-toolbar-btn"
                      aria-label="コード"
                      title="コード (`code` / ```)"
                      onClick={() => handleToolbarAction('code')}
                    >
                      <Code size={15} aria-hidden="true" />
                    </button>
                  </div>

                  <span
                    role="separator"
                    aria-orientation="vertical"
                    className="md-toolbar-sep"
                  />

                  <div role="group" aria-label="リストとリンク" className="md-toolbar-group">
                    <button
                      type="button"
                      className="md-toolbar-btn"
                      aria-label="チェックリスト"
                      title="チェックリスト (- [ ] )"
                      onClick={() => handleToolbarAction('checklist')}
                    >
                      <CheckSquare size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="md-toolbar-btn"
                      aria-label="箇条書き"
                      title="箇条書き (- )"
                      onClick={() => handleToolbarAction('bullet')}
                    >
                      <List size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="md-toolbar-btn"
                      aria-label="リンクを挿入"
                      title="リンク ([text](url))"
                      onClick={() => handleToolbarAction('link')}
                    >
                      <Link2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {effectiveViewMode === 'split' ? (
                  <div className="editor-split-grid">
                    <textarea
                      id={textareaId}
                      ref={textareaRef}
                      className="text-area editor-textarea editor-split-textarea"
                      placeholder="ここにメモを入力（この本文は AES-256-GCM で暗号化されて保存されます）..."
                      aria-label="メモ本文"
                      value={body}
                      onChange={(e) => onBodyChange(e.target.value)}
                      onKeyDown={handleTextareaKeyDown}
                    />
                    <div className="editor-split-preview" aria-label="リアルタイムプレビュー">
                      <MarkdownPreview
                        content={body}
                        interactiveChecklist={!isDecrypting && !decryptError}
                        onToggleChecklistLine={onToggleChecklistLine}
                      />
                    </div>
                  </div>
                ) : (
                  <textarea
                    id={textareaId}
                    ref={textareaRef}
                    className="text-area editor-textarea"
                    placeholder="ここにメモを入力（この本文は AES-256-GCM で暗号化されて保存されます）..."
                    aria-label="メモ本文"
                    value={body}
                    onChange={(e) => onBodyChange(e.target.value)}
                    onKeyDown={handleTextareaKeyDown}
                  />
                )}
              </>
            )}
          </>
        )}
      </div>

      <div className="editor-meta-bar" aria-label="メモ情報">
        <span>
          {bodyStats.chars.toLocaleString('ja-JP')} 文字・{bodyStats.lines.toLocaleString('ja-JP')} 行
        </span>
        <span>
          {isNewDraft
            ? '新規下書き'
            : [
                formattedUpdated ? `更新: ${formattedUpdated}` : null,
                formattedCreated ? `作成: ${formattedCreated}` : null,
              ]
                .filter(Boolean)
                .join(' / ')}
        </span>
      </div>

      <div className="editor-actionbar">
        {isTrashedNote ? (
          <>
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={onPermanentDeleteRequest}
              disabled={isSaving}
            >
              <Trash2 size={17} aria-hidden="true" />
              <span>完全に削除</span>
            </button>

            <button
              type="button"
              className="btn btn-primary"
              onClick={onRestore}
              disabled={isSaving}
            >
              <RotateCcw size={17} aria-hidden="true" />
              <span>元の場所へ復元</span>
            </button>
          </>
        ) : effectiveViewMode === 'preview' && !isDirty && !isNewDraft ? (
          <>
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={onDeleteRequest}
              disabled={isSaving}
            >
              <Trash2 size={17} aria-hidden="true" />
              <span>ゴミ箱へ</span>
            </button>

            <div className="editor-actionbar-right">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onCopyBody}
                disabled={!body || isDecrypting}
              >
                <Copy size={17} aria-hidden="true" />
                <span>本文コピー</span>
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onViewModeChange('edit')}
                disabled={isDecrypting}
              >
                <Pencil size={17} aria-hidden="true" />
                <span>編集</span>
              </button>
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={onDeleteRequest}
              disabled={isNewDraft || isSaving}
            >
              <Trash2 size={17} aria-hidden="true" />
              <span>ゴミ箱へ</span>
            </button>

            <button
              type="button"
              className="btn btn-primary"
              onClick={onSave}
              disabled={isSaving || isDecrypting || (!isDirty && !isNewDraft)}
            >
              <Save size={17} aria-hidden="true" />
              <span>{isSaving ? '暗号化・保存中...' : '保存・同期'}</span>
            </button>
          </>
        )}
      </div>
    </section>
  );
}
