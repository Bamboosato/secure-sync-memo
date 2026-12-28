import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Timestamp } from 'firebase/firestore';
import {
  ArrowLeft,
  Bold,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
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
import {
  type NoteSwipeDirection,
  type SwipeAxisLock,
  type SwipeEvaluation,
  evaluateHorizontalSwipe,
  hasHorizontallyScrollableAncestor,
  isTouchWithinEdgeGuard,
  resolveSwipeAxisLock,
} from '../lib/noteSwipe';
import { MarkdownPreview } from './MarkdownPreview';

export type EditorViewMode = 'preview' | 'split' | 'edit';

export interface NoteNavigationState {
  currentIndex: number;
  total: number;
  hasPrev: boolean;
  hasNext: boolean;
}

interface NoteEditorProps {
  hasSelection: boolean;
  noteId: string | null;
  isNewDraft: boolean;
  isPinned: boolean;
  isTrashView: boolean;
  isTrashedNote: boolean;
  canSplitView: boolean;
  isMobileViewport?: boolean;
  hasOpenModal?: boolean;
  noteNavigation?: NoteNavigationState | null;
  transitionDirection?: NoteSwipeDirection | null;
  transitionKey?: number;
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
  onNavigateNote?: (direction: NoteSwipeDirection) => void;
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
  noteId,
  isNewDraft,
  isPinned,
  isTrashView,
  isTrashedNote,
  canSplitView,
  isMobileViewport = false,
  hasOpenModal = false,
  noteNavigation = null,
  transitionDirection = null,
  transitionKey = 0,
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
  onNavigateNote,
}: NoteEditorProps) {
  const [tagDraft, setTagDraft] = useState('');
  const [tagInputFocused, setTagInputFocused] = useState(false);
  const [swipeState, setSwipeState] = useState<SwipeEvaluation | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const bodyWrapRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Partial<Record<EditorViewMode, HTMLButtonElement | null>>>({});
  const swipeGestureRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    viewportWidth: number;
    axisLock: SwipeAxisLock;
  } | null>(null);
  const textareaId = useId();
  const tabIdPrefix = useId();

  useEffect(() => {
    setTagDraft('');
    setTagInputFocused(false);
    if (bodyWrapRef.current) {
      bodyWrapRef.current.scrollTop = 0;
    }
  }, [noteId, isNewDraft, hasSelection]);

  const effectiveViewMode: EditorViewMode = isTrashedNote
    ? 'preview'
    : !canSplitView && viewMode === 'split'
      ? 'edit'
      : viewMode;

  const showMobileNoteNav =
    effectiveViewMode === 'preview' &&
    !isNewDraft &&
    Boolean(noteNavigation && noteNavigation.total > 1);

  const canSwipeNotes = Boolean(
    hasSelection && isMobileViewport && showMobileNoteNav && !hasOpenModal && onNavigateNote,
  );

  const navRef = useRef({
    hasPrev: noteNavigation?.hasPrev ?? false,
    hasNext: noteNavigation?.hasNext ?? false,
    onNavigateNote,
  });
  navRef.current = {
    hasPrev: noteNavigation?.hasPrev ?? false,
    hasNext: noteNavigation?.hasNext ?? false,
    onNavigateNote,
  };

  useEffect(() => {
    swipeGestureRef.current = null;
    setSwipeState(null);
  }, [noteId, effectiveViewMode, canSwipeNotes]);

  useEffect(() => {
    const bodyWrapEl = bodyWrapRef.current;
    if (!canSwipeNotes || !bodyWrapEl) {
      return;
    }

    const clearGesture = () => {
      swipeGestureRef.current = null;
      setSwipeState(null);
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        clearGesture();
        return;
      }
      if (typeof document !== 'undefined' && document.querySelector('dialog:modal')) {
        return;
      }
      if (typeof window !== 'undefined' && window.getSelection()?.toString().trim()) {
        return;
      }
      const touch = e.touches[0];
      if (!touch) {
        return;
      }
      const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
      if (isTouchWithinEdgeGuard(touch.clientX, viewportWidth)) {
        return;
      }
      if (hasHorizontallyScrollableAncestor(e.target, bodyWrapEl)) {
        return;
      }
      swipeGestureRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: Date.now(),
        viewportWidth,
        axisLock: 'undecided',
      };
    };

    const handleTouchMove = (e: TouchEvent) => {
      const gesture = swipeGestureRef.current;
      if (!gesture) {
        return;
      }
      if (e.touches.length !== 1) {
        clearGesture();
        return;
      }
      const touch = e.touches[0];
      if (!touch) {
        return;
      }

      const dx = touch.clientX - gesture.startX;
      const dy = touch.clientY - gesture.startY;

      if (gesture.axisLock === 'undecided') {
        const nextLock = resolveSwipeAxisLock(dx, dy);
        if (nextLock === 'undecided') {
          return;
        }
        if (nextLock === 'vertical') {
          swipeGestureRef.current = null;
          return;
        }
        gesture.axisLock = 'horizontal';
      }

      if (typeof window !== 'undefined' && window.getSelection()?.toString().trim()) {
        clearGesture();
        return;
      }

      e.preventDefault();
      const evaluation = evaluateHorizontalSwipe({
        dx,
        elapsedMs: Date.now() - gesture.startTime,
        viewportWidth: gesture.viewportWidth,
        hasPrev: navRef.current.hasPrev,
        hasNext: navRef.current.hasNext,
      });
      setSwipeState(evaluation);
    };

    const handleTouchEnd = (e: TouchEvent) => {
      const gesture = swipeGestureRef.current;
      if (!gesture) {
        return;
      }
      if (gesture.axisLock !== 'horizontal') {
        swipeGestureRef.current = null;
        return;
      }
      const touch = e.changedTouches[0];
      const dx = touch ? touch.clientX - gesture.startX : 0;
      const evaluation = evaluateHorizontalSwipe({
        dx,
        elapsedMs: Date.now() - gesture.startTime,
        viewportWidth: gesture.viewportWidth,
        hasPrev: navRef.current.hasPrev,
        hasNext: navRef.current.hasNext,
      });
      clearGesture();
      if (evaluation.willCommit) {
        navRef.current.onNavigateNote?.(evaluation.direction);
      }
    };

    bodyWrapEl.addEventListener('touchstart', handleTouchStart, { passive: true });
    bodyWrapEl.addEventListener('touchmove', handleTouchMove, { passive: false });
    bodyWrapEl.addEventListener('touchend', handleTouchEnd, { passive: true });
    bodyWrapEl.addEventListener('touchcancel', clearGesture, { passive: true });

    return () => {
      bodyWrapEl.removeEventListener('touchstart', handleTouchStart);
      bodyWrapEl.removeEventListener('touchmove', handleTouchMove);
      bodyWrapEl.removeEventListener('touchend', handleTouchEnd);
      bodyWrapEl.removeEventListener('touchcancel', clearGesture);
    };
  }, [canSwipeNotes]);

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

  const previewTabId = `${tabIdPrefix}-tab-preview`;
  const splitTabId = `${tabIdPrefix}-tab-split`;
  const editTabId = `${tabIdPrefix}-tab-edit`;
  const tabPanelId = `${tabIdPrefix}-tabpanel`;
  const activeTabId =
    effectiveViewMode === 'preview'
      ? previewTabId
      : effectiveViewMode === 'split'
        ? splitTabId
        : editTabId;

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const availableModes: EditorViewMode[] = canSplitView
      ? ['preview', 'split', 'edit']
      : ['preview', 'edit'];
    const currentIndex = availableModes.indexOf(effectiveViewMode);
    if (currentIndex === -1) return;

    let nextMode: EditorViewMode | null = null;
    if (e.key === 'ArrowRight') {
      nextMode = availableModes[(currentIndex + 1) % availableModes.length]!;
    } else if (e.key === 'ArrowLeft') {
      nextMode =
        availableModes[(currentIndex - 1 + availableModes.length) % availableModes.length]!;
    } else if (e.key === 'Home') {
      nextMode = availableModes[0]!;
    } else if (e.key === 'End') {
      nextMode = availableModes[availableModes.length - 1]!;
    }

    if (!nextMode) return;
    e.preventDefault();
    onViewModeChange(nextMode);
    tabRefs.current[nextMode]?.focus();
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

  const previewContentClass = [
    'editor-preview-content',
    swipeState === null && transitionDirection === 'next' ? 'preview-slide-from-right' : '',
    swipeState === null && transitionDirection === 'prev' ? 'preview-slide-from-left' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const previewDragStyle =
    swipeState !== null
      ? { transform: `translateX(${swipeState.visualOffsetPx}px)` }
      : undefined;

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
              ref={(el) => {
                tabRefs.current.preview = el;
              }}
              id={previewTabId}
              type="button"
              role="tab"
              aria-selected={effectiveViewMode === 'preview'}
              aria-controls={tabPanelId}
              tabIndex={effectiveViewMode === 'preview' ? 0 : -1}
              className={`editor-tab ${effectiveViewMode === 'preview' ? 'active' : ''}`}
              onClick={() => onViewModeChange('preview')}
              onKeyDown={handleTabKeyDown}
              title="プレビュー (Ctrl / Cmd + E)"
            >
              <Eye size={14} aria-hidden="true" />
              <span>プレビュー</span>
            </button>
            {canSplitView && (
              <button
                ref={(el) => {
                  tabRefs.current.split = el;
                }}
                id={splitTabId}
                type="button"
                role="tab"
                aria-selected={effectiveViewMode === 'split'}
                aria-controls={tabPanelId}
                tabIndex={effectiveViewMode === 'split' ? 0 : -1}
                className={`editor-tab ${effectiveViewMode === 'split' ? 'active' : ''}`}
                onClick={() => onViewModeChange('split')}
                onKeyDown={handleTabKeyDown}
                title="編集とプレビューを横並び表示"
              >
                <Columns2 size={14} aria-hidden="true" />
                <span>分割</span>
              </button>
            )}
            <button
              ref={(el) => {
                tabRefs.current.edit = el;
              }}
              id={editTabId}
              type="button"
              role="tab"
              aria-selected={effectiveViewMode === 'edit'}
              aria-controls={tabPanelId}
              tabIndex={effectiveViewMode === 'edit' ? 0 : -1}
              className={`editor-tab ${effectiveViewMode === 'edit' ? 'active' : ''}`}
              onClick={() => onViewModeChange('edit')}
              onKeyDown={handleTabKeyDown}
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
          )}

          <span className="topbar-actions-sep desktop-only" aria-hidden="true" />

          {isTrashedNote ? (
            <>
              <button
                type="button"
                className="btn btn-danger-outline btn-topbar-compact desktop-only"
                onClick={onPermanentDeleteRequest}
                disabled={isSaving}
              >
                <Trash2 size={15} aria-hidden="true" />
                <span>完全に削除</span>
              </button>
              <button
                type="button"
                className="btn btn-primary btn-topbar-compact desktop-only"
                onClick={onRestore}
                disabled={isSaving}
              >
                <RotateCcw size={15} aria-hidden="true" />
                <span>元の場所へ復元</span>
              </button>
            </>
          ) : effectiveViewMode === 'preview' && !isDirty && !isNewDraft ? (
            <>
              <button
                type="button"
                className="btn btn-danger-outline btn-topbar-compact desktop-only"
                onClick={onDeleteRequest}
                disabled={isSaving}
                aria-label="ゴミ箱へ"
                title="ゴミ箱へ"
              >
                <Trash2 size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn btn-primary btn-topbar-compact desktop-only"
                onClick={() => onViewModeChange('edit')}
                disabled={isDecrypting}
                title="編集 (Ctrl / Cmd + E)"
              >
                <Pencil size={15} aria-hidden="true" />
                <span>編集</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-danger-outline btn-topbar-compact desktop-only"
                onClick={onDeleteRequest}
                disabled={isNewDraft || isSaving}
                aria-label="ゴミ箱へ"
                title="ゴミ箱へ"
              >
                <Trash2 size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn btn-primary btn-topbar-compact desktop-only"
                onClick={onSave}
                disabled={isSaving || isDecrypting || (!isDirty && !isNewDraft)}
                title="保存・同期 (Ctrl / Cmd + S)"
              >
                <Save size={15} aria-hidden="true" />
                <span>{isSaving ? '保存中...' : '保存・同期'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div
        ref={bodyWrapRef}
        id={isTrashedNote ? undefined : tabPanelId}
        role={isTrashedNote ? undefined : 'tabpanel'}
        aria-labelledby={isTrashedNote ? undefined : activeTabId}
        className="editor-body-wrap"
      >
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
          <div
            key={`${noteId ?? 'none'}-${transitionKey}`}
            className={previewContentClass}
            style={previewDragStyle}
          >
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
          </div>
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
                <span key={tag} className="tag-chip tag-chip-editable">
                  <span>#{tag}</span>
                  <button
                    type="button"
                    className="tag-chip-remove"
                    onClick={() => onTagsChange(tags.filter((t) => t !== tag))}
                    aria-label={`タグ ${tag} を削除`}
                  >
                    <X size={13} aria-hidden="true" />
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

      {swipeState !== null && (
        <div
          className="swipe-nav-indicator"
          data-side={swipeState.direction}
          data-ready={swipeState.willCommit ? 'true' : undefined}
          data-boundary={!swipeState.canNavigate ? 'true' : undefined}
          style={{
            opacity: swipeState.canNavigate
              ? 0.35 + swipeState.progress * 0.65
              : 0.25 + swipeState.progress * 0.4,
            transform: `translateY(-50%) translateX(${
              swipeState.direction === 'prev'
                ? Math.round(swipeState.progress * 8)
                : -Math.round(swipeState.progress * 8)
            }px) scale(${swipeState.willCommit ? 1.06 : 0.92 + swipeState.progress * 0.08})`,
          }}
          aria-hidden="true"
        >
          {swipeState.direction === 'prev' ? (
            <ChevronLeft size={20} aria-hidden="true" />
          ) : (
            <ChevronRight size={20} aria-hidden="true" />
          )}
        </div>
      )}

      <div
        className={`editor-meta-bar${showMobileNoteNav ? ' has-mobile-pager' : ''}`}
        aria-label="メモ情報"
      >
        <div className="editor-meta-info">
          <span>
            {bodyStats.chars.toLocaleString('ja-JP')} 文字・{bodyStats.lines.toLocaleString('ja-JP')} 行
          </span>
          <span className="editor-meta-dates">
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

        {showMobileNoteNav && noteNavigation && onNavigateNote && (
          <nav className="mobile-note-pager" aria-label="メモの切り替え">
            <button
              type="button"
              className="mobile-note-pager-btn"
              onClick={() => onNavigateNote('prev')}
              disabled={!noteNavigation.hasPrev}
              aria-label="前のメモへ"
              title="前のメモへ"
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <span className="mobile-note-pager-count" aria-live="polite">
              {noteNavigation.currentIndex + 1} / {noteNavigation.total}
            </span>
            <button
              type="button"
              className="mobile-note-pager-btn"
              onClick={() => onNavigateNote('next')}
              disabled={!noteNavigation.hasNext}
              aria-label="次のメモへ"
              title="次のメモへ"
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </nav>
        )}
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

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onViewModeChange('edit')}
              disabled={isDecrypting}
            >
              <Pencil size={17} aria-hidden="true" />
              <span>編集</span>
            </button>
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
