import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type User, onAuthStateChanged } from 'firebase/auth';
import type { Timestamp } from 'firebase/firestore';
import { HelpCircle, Lock, PanelLeftClose, PanelLeftOpen, RefreshCw, Settings } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { ConfirmDialog } from './components/ConfirmDialog';
import { HelpDialog } from './components/HelpDialog';
import { LineIntegrationSettings } from './components/LineIntegrationSettings';
import { LoginScreen } from './components/LoginScreen';
import { type EditorViewMode, NoteEditor } from './components/NoteEditor';
import { NoteList, type NoteListMode } from './components/NoteList';
import { SettingsDialog, type SyncMode } from './components/SettingsDialog';
import { SetupEncryptionScreen } from './components/SetupEncryptionScreen';
import { SyncStatusBadge } from './components/SyncStatusBadge';
import {
  type ToastAction,
  ToastContainer,
  type ToastItem,
  type ToastTone,
} from './components/ToastContainer';
import { UnlockScreen } from './components/UnlockScreen';
import { UpdateBanner } from './components/UpdateBanner';
import { useLineInboxImport } from './hooks/useLineInboxImport';
import { copyTextToClipboard, initCopyCommandHandler } from './lib/clipboard';
import { verifyKeyCheck } from './lib/crypto';
import { clearCachedDek, loadCachedDek, saveCachedDek } from './lib/dekCache';
import { type DraftSnapshot, EMPTY_DRAFT_SNAPSHOT, hasDraftChanges } from './lib/draftState';
import { auth, secureSignOut } from './lib/firebase';
import { initFormValidationSync } from './lib/formValidation';
import {
  type PendingLaunchIntent,
  captureLaunchIntentFromWindow,
  clearStoredLaunchIntent,
} from './lib/launchParams';
import { lineEnabled, type LineLaunch } from './lib/lineLink';
import { toggleMarkdownChecklistLine } from './lib/markdown';
import { type NoteSwipeDirection, getNoteNeighbors } from './lib/noteSwipe';
import { matchAppShortcut } from './lib/shortcuts';
import {
  type NoteListItem,
  decryptNoteBody,
  emptyTrash,
  permanentlyDeleteNote,
  refreshNotesOnce,
  restoreNote,
  saveNote,
  softDeleteNote,
  subscribeToNotes,
  updateNotePinState,
  updateNoteSortOrders,
} from './lib/notes';
import {
  computeReorderUpdate,
  computeTopSortOrder,
  getEffectiveSortOrder,
  sortTrashedNotes,
  splitAndSortNotes,
} from './lib/noteOrdering';
import { type UserKeyDocument, fetchUserKeyDoc } from './lib/userKey';

const SYNC_MODE_STORAGE_KEY = 'secure-sync-memo:sync-mode';
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'secure-sync-memo:sidebar-collapsed';

interface ConfirmRequest {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone: 'danger' | 'primary';
  secondaryActionLabel?: string;
  secondaryActionTone?: 'danger' | 'danger-outline' | 'primary' | 'secondary';
  onSecondaryAction?: () => void;
  onConfirm: () => void;
  targetNoteId?: string;
}

function loadInitialSyncMode(): SyncMode {
  try {
    const saved = localStorage.getItem(SYNC_MODE_STORAGE_KEY);
    return saved === 'auto' ? 'auto' : 'manual';
  } catch {
    return 'manual';
  }
}

function loadInitialSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function App({ initialLineLaunch = null }: { initialLineLaunch?: LineLaunch | null }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [keyLoading, setKeyLoading] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [keyDoc, setKeyDoc] = useState<UserKeyDocument | null>(null);
  const [dek, setDek] = useState<CryptoKey | null>(null);
  const [rememberDevice, setRememberDevice] = useState(false);

  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [syncMode, setSyncMode] = useState<SyncMode>(loadInitialSyncMode);

  const [notes, setNotes] = useState<NoteListItem[]>([]);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [listMode, setListMode] = useState<NoteListMode>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [isNewDraft, setIsNewDraft] = useState(false);
  const [mobileView, setMobileView] = useState<'list' | 'editor'>('list');
  const [editorViewMode, setEditorViewMode] = useState<EditorViewMode>('preview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(loadInitialSidebarCollapsed);
  const [canSplitView, setCanSplitView] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : false,
  );
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  );
  const [noteTransition, setNoteTransition] = useState<{
    noteId: string;
    direction: NoteSwipeDirection;
    seq: number;
  } | null>(null);

  const [draftTitle, setDraftTitle] = useState('');
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [draftBody, setDraftBody] = useState('');
  const [draftIsPinned, setDraftIsPinned] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [lineLaunch, setLineLaunch] = useState(initialLineLaunch);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [isUpdatingApp, setIsUpdatingApp] = useState(false);
  const [checklistPendingNoteId, setChecklistPendingNoteId] = useState<string | null>(null);
  const isChecklistSavePending = checklistPendingNoteId !== null;
  const [pendingLaunchIntent, setPendingLaunchIntent] = useState<PendingLaunchIntent | null>(
    () => captureLaunchIntentFromWindow(),
  );

  const decryptSeqRef = useRef(0);
  const authSeqRef = useRef(0);
  const previousUidRef = useRef<string | null>(null);
  const editorSessionRef = useRef(0);
  const noteTransitionSeqRef = useRef(0);
  const savingNoteRef = useRef<{ id: string | null } | null>(null);
  const cancelledNotesRef = useRef(new Set<string>());
  const lineOrderNotesRef = useRef<NoteListItem[] | null>(null);
  const toastSeqRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lastDecryptedRef = useRef<{ id: string; iv: string; ciphertext: string; body: string } | null>(null);
  const savedBaselineRef = useRef<DraftSnapshot | null>(null);
  const draftValuesRef = useRef<DraftSnapshot>(EMPTY_DRAFT_SNAPSHOT);
  draftValuesRef.current = {
    title: draftTitle,
    tags: draftTags,
    body: draftBody,
    isPinned: draftIsPinned,
  };
  const swRegistrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const checklistSaveTimerRef = useRef<number | null>(null);
  const checklistPendingRef = useRef<{
    noteId: string;
    title: string;
    tags: string[];
    body: string;
    isPinned: boolean;
    sortOrder: number;
    existingCreatedAt: Timestamp | null;
  } | null>(null);
  const selectedNoteIdRef = useRef<string | null>(null);
  selectedNoteIdRef.current = selectedNoteId;
  const isNewDraftRef = useRef(false);
  isNewDraftRef.current = isNewDraft;

  const cancelChecklistSave = useCallback(() => {
    if (checklistSaveTimerRef.current !== null) {
      window.clearTimeout(checklistSaveTimerRef.current);
      checklistSaveTimerRef.current = null;
    }
    checklistPendingRef.current = null;
    setChecklistPendingNoteId(null);
  }, []);

  const pushToast = useCallback(
    (
      message: string,
      tone: ToastTone = 'info',
      options?: { action?: ToastAction; durationMs?: number },
    ) => {
      const id = `toast-${++toastSeqRef.current}`;
      setToasts((prev) => [
        ...prev.slice(-1),
        {
          id,
          message,
          tone,
          action: options?.action,
          durationMs: options?.durationMs,
        },
      ]);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const getImportNotes = useCallback(() => lineOrderNotesRef.current, []);
  const onLineImported = useCallback((count: number) => {
    pushToast(`LINEから ${count} 件のメモを取り込みました。`, 'success');
  }, [pushToast]);
  const onLineCancelled = useCallback((ids: string[], notify: boolean) => {
    const newlyCancelled = ids.filter((id) => !cancelledNotesRef.current.has(id));
    if (!newlyCancelled.length) return;
    for (const id of newlyCancelled) cancelledNotesRef.current.add(id);
    const cancelled = (id: string | null | undefined) => id != null && cancelledNotesRef.current.has(id);
    setNotes((existing) => existing.filter(({ id }) => !cancelled(id)));
    if (cancelled(checklistPendingRef.current?.noteId)) cancelChecklistSave();
    if (cancelled(savingNoteRef.current?.id)) {
      savingNoteRef.current = null;
      setIsSaving(false);
      setChecklistPendingNoteId(checklistPendingRef.current?.noteId ?? null);
    }
    const selectedWasCancelled = cancelled(selectedNoteIdRef.current);
    if (selectedWasCancelled) {
      decryptSeqRef.current += 1;
      lastDecryptedRef.current = null;
      savedBaselineRef.current = null;
      selectedNoteIdRef.current = null;
      setSelectedNoteId(null);
      setIsNewDraft(false);
      setEditorViewMode('preview');
      setNoteTransition(null);
      setDraftTitle('');
      setDraftTags([]);
      setDraftBody('');
      setDraftIsPinned(false);
      setIsDirty(false);
      setIsDecrypting(false);
      setDecryptError(null);
      setMobileView('list');
    }
    setConfirmRequest((request) => selectedWasCancelled || cancelled(request?.targetNoteId) ? null : request);
    if (notify || selectedWasCancelled) pushToast('LINEの送信取消を反映しました。', 'info');
  }, [cancelChecklistSave, pushToast]);
  const lineIntegration = useLineInboxImport({
    uid: lineEnabled ? user?.uid ?? null : null, dek, getNotes: getImportNotes,
    onImported: onLineImported, onCancelled: onLineCancelled,
  });
  const { stop: stopLineImport, notesChanged: notifyLineNotesChanged } = lineIntegration;
  const clearLineLaunch = useCallback(() => setLineLaunch(null), []);
  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    clearLineLaunch();
  }, [clearLineLaunch]);

  useEffect(() => {
    if (lineLaunch && dek) setSettingsOpen(true);
  }, [lineLaunch, dek]);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      swRegistrationRef.current = registration ?? null;
    },
  });

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void swRegistrationRef.current?.update();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const applyUpdateNow = useCallback(async () => {
    if (isUpdatingApp) return;
    setIsUpdatingApp(true);
    try {
      await updateServiceWorker(true);
    } catch {
      setIsUpdatingApp(false);
    }
  }, [isUpdatingApp, updateServiceWorker]);

  const handleApplyAppUpdate = useCallback(() => {
    if (isUpdatingApp) return;
    if (isDirty) {
      setConfirmRequest({
        title: 'アプリを更新しますか？',
        message: '未保存の変更があります。破棄してアプリを更新しますか？',
        confirmLabel: '破棄して更新',
        tone: 'danger',
        onConfirm: () => void applyUpdateNow(),
      });
      return;
    }
    void applyUpdateNow();
  }, [isUpdatingApp, isDirty, applyUpdateNow]);

  const clearSessionState = useCallback(() => {
    stopLineImport();
    lineOrderNotesRef.current = null;
    editorSessionRef.current += 1;
    decryptSeqRef.current += 1;
    savingNoteRef.current = null;
    cancelledNotesRef.current.clear();
    setIsSaving(false);
    setIsDecrypting(false);
    setIsRefreshing(false);
    cancelChecklistSave();
    lastDecryptedRef.current = null;
    savedBaselineRef.current = null;
    setDek(null);
    setRememberDevice(false);
    setKeyDoc(null);
    setNotes([]);
    setListMode('active');
    setSelectedNoteId(null);
    setIsNewDraft(false);
    setEditorViewMode('preview');
    setNoteTransition(null);
    setDraftTitle('');
    setDraftTags([]);
    setDraftBody('');
    setDraftIsPinned(false);
    setIsDirty(false);
    setDecryptError(null);
    setNotesError(null);
    setMobileView('list');
    setSettingsOpen(false);
    setConfirmRequest(null);
    setToasts([]);
  }, [cancelChecklistSave, stopLineImport]);

  useEffect(() => {
    return initFormValidationSync(document.body);
  }, []);

  useEffect(() => {
    return initCopyCommandHandler();
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      const currentAuthSeq = ++authSeqRef.current;
      if (previousUidRef.current && previousUidRef.current !== nextUser?.uid) setLineLaunch(null);
      previousUidRef.current = nextUser?.uid ?? null;
      clearSessionState();
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        return;
      }

      setKeyLoading(true);
      setKeyError(null);
      try {
        const fetched = await fetchUserKeyDoc(nextUser.uid);
        if (authSeqRef.current !== currentAuthSeq) return;
        setKeyDoc(fetched);

        if (fetched) {
          const cachedDek = await loadCachedDek(nextUser.uid);
          if (authSeqRef.current !== currentAuthSeq) return;
          if (cachedDek) {
            const isValid = await verifyKeyCheck(fetched.keyCheck, cachedDek);
            if (authSeqRef.current !== currentAuthSeq) return;
            if (isValid) {
              setDek(cachedDek);
              setRememberDevice(true);
            } else {
              await clearCachedDek(nextUser.uid);
              setRememberDevice(false);
            }
          }
        }
      } catch {
        if (authSeqRef.current !== currentAuthSeq) return;
        setKeyError(
          '暗号化設定の読み込みに失敗しました。ネットワークまたは Firestore ルールを確認してください。',
        );
      } finally {
        if (authSeqRef.current === currentAuthSeq) {
          setKeyLoading(false);
        }
      }
    });

    return () => unsubscribe();
  }, [clearSessionState]);

  useEffect(() => {
    if (!user || !dek) {
      return;
    }

    setNotesError(null);
    const editSession = editorSessionRef.current;
    let active = true;
    const unsubscribe = subscribeToNotes(
      user.uid,
      (incomingNotes, fromCache) => {
        if (active && editorSessionRef.current === editSession && auth.currentUser?.uid === user.uid) {
          const visibleNotes = incomingNotes.filter(({ id }) => !cancelledNotesRef.current.has(id));
          setNotes(visibleNotes);
          // Cached snapshots remain visible while LINE ordering waits for the server list.
          lineOrderNotesRef.current = fromCache ? null : visibleNotes;
          if (!fromCache) notifyLineNotesChanged();
        }
      },
      () => {
        if (active && editorSessionRef.current === editSession) {
          lineOrderNotesRef.current = null;
          setNotesError('メモの同期リスナーでエラーが発生しました。');
        }
      },
    );

    return () => { active = false; unsubscribe(); };
  }, [user, dek, notifyLineNotesChanged]);

  const selectedNote = useMemo(
    () => notes.find((n) => n.id === selectedNoteId) ?? null,
    [notes, selectedNoteId],
  );

  // Decrypt selected note whenever selection changes or remote update arrives while clean.
  useEffect(() => {
    if (!dek || !selectedNote || isNewDraft || isDirty || checklistPendingNoteId === selectedNote.id) {
      return;
    }

    setDraftTitle(selectedNote.title);
    setDraftTags(selectedNote.tags);
    setDraftIsPinned(selectedNote.isPinned);

    const prevDecrypted = lastDecryptedRef.current;
    if (
      prevDecrypted &&
      prevDecrypted.id === selectedNote.id &&
      prevDecrypted.iv === selectedNote.iv &&
      prevDecrypted.ciphertext === selectedNote.ciphertext
    ) {
      savedBaselineRef.current = {
        title: selectedNote.title,
        tags: selectedNote.tags,
        body: prevDecrypted.body,
        isPinned: selectedNote.isPinned,
      };
      return;
    }

    const currentSeq = ++decryptSeqRef.current;
    setIsDecrypting(true);
    setDecryptError(null);

    void decryptNoteBody(selectedNote, dek)
      .then((plainBody) => {
        if (decryptSeqRef.current !== currentSeq) return;
        lastDecryptedRef.current = {
          id: selectedNote.id,
          iv: selectedNote.iv,
          ciphertext: selectedNote.ciphertext,
          body: plainBody,
        };
        savedBaselineRef.current = {
          title: selectedNote.title,
          tags: selectedNote.tags,
          body: plainBody,
          isPinned: selectedNote.isPinned,
        };
        setDraftBody(plainBody);
        setIsDecrypting(false);
      })
      .catch(() => {
        if (decryptSeqRef.current !== currentSeq) return;
        savedBaselineRef.current = null;
        setDraftBody('');
        setDecryptError(
          'このメモの復号に失敗しました。暗号化鍵が異なるか、データが破損している可能性があります。',
        );
        setIsDecrypting(false);
      });
  }, [dek, selectedNote, isNewDraft, isDirty, checklistPendingNoteId]);

  const activeNotes = useMemo(
    () => notes.filter((n) => !n.isDeleted),
    [notes],
  );

  const trashedNotes = useMemo(
    () => sortTrashedNotes(notes.filter((n) => n.isDeleted)),
    [notes],
  );

  const { pinnedNotes: allPinnedNotes, unpinnedNotes: allUnpinnedNotes } = useMemo(
    () => splitAndSortNotes(activeNotes),
    [activeNotes],
  );

  const handleSyncModeChange = (mode: SyncMode) => {
    setSyncMode(mode);
    try {
      localStorage.setItem(SYNC_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage quota errors.
    }
  };

  const flushChecklistSave = useCallback(async () => {
    if (checklistSaveTimerRef.current !== null) {
      window.clearTimeout(checklistSaveTimerRef.current);
      checklistSaveTimerRef.current = null;
    }

    const pending = checklistPendingRef.current;
    if (!pending) {
      setChecklistPendingNoteId(null);
      return;
    }
    checklistPendingRef.current = null;

    if (!user || !dek || cancelledNotesRef.current.has(pending.noteId)) {
      setChecklistPendingNoteId(null);
      return;
    }

    const editSession = editorSessionRef.current;
    const authSession = authSeqRef.current;
    const operation = { id: pending.noteId };
    const canCommit = () => authSeqRef.current === authSession && auth.currentUser?.uid === user.uid &&
      !cancelledNotesRef.current.has(pending.noteId);
    const isCurrent = () => editorSessionRef.current === editSession && canCommit();
    savingNoteRef.current = operation;
    setIsSaving(true);
    setNotesError(null);
    try {
      await saveNote(
        user.uid,
        {
          id: pending.noteId,
          title: pending.title,
          tags: pending.tags,
          body: pending.body,
          isPinned: pending.isPinned,
          sortOrder: pending.sortOrder,
          existingCreatedAt: pending.existingCreatedAt,
        },
        dek, canCommit,
      );
      if (
        isCurrent() &&
        selectedNoteIdRef.current === pending.noteId &&
        !isNewDraftRef.current &&
        savedBaselineRef.current
      ) {
        savedBaselineRef.current = {
          ...savedBaselineRef.current,
          body: pending.body,
        };
      }
    } catch {
      if (!isCurrent()) return;
      if (selectedNoteIdRef.current === pending.noteId && !isNewDraftRef.current) {
        setIsDirty(true);
      }
      setNotesError('チェックリストの保存・暗号化に失敗しました。');
    } finally {
      if (isCurrent() && savingNoteRef.current === operation) {
        savingNoteRef.current = null;
        setIsSaving(false);
        if (!checklistPendingRef.current) {
          setChecklistPendingNoteId(null);
        }
      }
    }
  }, [user, dek]);

  const handleToggleChecklistLine = useCallback(
    (lineIndex: number) => {
      if (isDecrypting || decryptError || (selectedNoteId && cancelledNotesRef.current.has(selectedNoteId))) return;
      const nextBody = toggleMarkdownChecklistLine(draftBody, lineIndex);
      if (nextBody === draftBody) return;

      setDraftBody(nextBody);

      if (isNewDraft || isDirty || !selectedNoteId) {
        setIsDirty(
          hasDraftChanges({
            isNewDraft,
            baseline: savedBaselineRef.current,
            draft: {
              title: draftTitle,
              tags: draftTags,
              body: nextBody,
              isPinned: draftIsPinned,
            },
          }),
        );
        return;
      }

      const targetIsPinned = selectedNote?.isPinned ?? draftIsPinned;
      const targetSortOrder = selectedNote
        ? getEffectiveSortOrder(selectedNote)
        : computeTopSortOrder(targetIsPinned ? allPinnedNotes : allUnpinnedNotes);

      checklistPendingRef.current = {
        noteId: selectedNoteId,
        title: draftTitle,
        tags: draftTags,
        body: nextBody,
        isPinned: targetIsPinned,
        sortOrder: targetSortOrder,
        existingCreatedAt: selectedNote?.createdAt ?? null,
      };
      setChecklistPendingNoteId(selectedNoteId);

      if (checklistSaveTimerRef.current !== null) {
        window.clearTimeout(checklistSaveTimerRef.current);
      }
      checklistSaveTimerRef.current = window.setTimeout(() => {
        checklistSaveTimerRef.current = null;
        void flushChecklistSave();
      }, 600);
    },
    [
      isDecrypting,
      decryptError,
      draftBody,
      isNewDraft,
      isDirty,
      selectedNoteId,
      selectedNote,
      draftIsPinned,
      draftTitle,
      draftTags,
      allPinnedNotes,
      allUnpinnedNotes,
      flushChecklistSave,
    ],
  );

  const handleViewModeChange = useCallback(
    (mode: EditorViewMode) => {
      if (mode !== 'preview' && checklistPendingRef.current) {
        void flushChecklistSave();
      }
      setEditorViewMode(mode);
    },
    [flushChecklistSave],
  );

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage quota errors.
      }
      return next;
    });
  }, []);

  const handleCopyBody = useCallback(async () => {
    if (!draftBody || isDecrypting) return;
    const ok = await copyTextToClipboard(draftBody);
    if (ok) {
      pushToast('本文をコピーしました', 'success');
    } else {
      pushToast('コピーに失敗しました', 'error');
    }
  }, [draftBody, isDecrypting, pushToast]);

  const handleSaveNote = useCallback(
    async (options?: { source?: 'manual' | 'auto' }): Promise<boolean> => {
      if (!user || !dek || (!selectedNoteId && !isNewDraft) || isSaving || isDecrypting) {
        return false;
      }
      if (selectedNoteId && cancelledNotesRef.current.has(selectedNoteId)) return false;

      cancelChecklistSave();
      const source = options?.source ?? 'manual';
      const savingTitle = draftTitle;
      const savingTags = draftTags;
      const savingBody = draftBody;
      const targetIsPinned = isNewDraft ? draftIsPinned : (selectedNote?.isPinned ?? draftIsPinned);
      const targetSortOrder =
        !isNewDraft && selectedNote
          ? getEffectiveSortOrder(selectedNote)
          : computeTopSortOrder(targetIsPinned ? allPinnedNotes : allUnpinnedNotes);

      const editSession = editorSessionRef.current;
      const authSession = authSeqRef.current;
      const operation = { id: selectedNoteId };
      const canCommit = () => authSeqRef.current === authSession && auth.currentUser?.uid === user.uid &&
        (!selectedNoteId || !cancelledNotesRef.current.has(selectedNoteId));
      const isCurrent = () => editorSessionRef.current === editSession && canCommit();
      savingNoteRef.current = operation;
      setIsSaving(true);
      setNotesError(null);
      try {
        const savedId = await saveNote(
          user.uid,
          {
            id: selectedNoteId ?? undefined,
            title: savingTitle,
            tags: savingTags,
            body: savingBody,
            isPinned: targetIsPinned,
            sortOrder: targetSortOrder,
            existingCreatedAt: selectedNote?.createdAt ?? null,
          },
          dek, canCommit,
        );
        if (!isCurrent()) return false;
        savedBaselineRef.current = {
          title: savingTitle,
          tags: savingTags,
          body: savingBody,
          isPinned: targetIsPinned,
        };
        setSelectedNoteId(savedId);
        setIsNewDraft(false);
        const stillDirty = hasDraftChanges({
          isNewDraft: false,
          baseline: savedBaselineRef.current,
          draft: draftValuesRef.current,
        });
        setIsDirty(stillDirty);
        if (source === 'manual') {
          pushToast('メモを保存しました', 'success');
        }
        return !stillDirty;
      } catch {
        if (isCurrent()) setNotesError('メモの保存・暗号化に失敗しました。');
        return false;
      } finally {
        if (isCurrent() && savingNoteRef.current === operation) {
          savingNoteRef.current = null;
          setIsSaving(false);
        }
      }
    },
    [
      user,
      dek,
      selectedNoteId,
      isNewDraft,
      isSaving,
      isDecrypting,
      cancelChecklistSave,
      draftTitle,
      draftTags,
      draftBody,
      draftIsPinned,
      selectedNote,
      allPinnedNotes,
      allUnpinnedNotes,
      pushToast,
    ],
  );

  // Optional auto-save debounce when syncMode === 'auto'
  useEffect(() => {
    if (
      syncMode !== 'auto' ||
      !isDirty ||
      isSaving ||
      isDecrypting ||
      confirmRequest !== null ||
      (!selectedNoteId && !isNewDraft)
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      void handleSaveNote({ source: 'auto' });
    }, 2000);

    return () => window.clearTimeout(timer);
  }, [syncMode, isDirty, isSaving, isDecrypting, confirmRequest, selectedNoteId, isNewDraft, handleSaveNote]);

  const runWithDirtyCheck = useCallback(
    (action: () => void) => {
      if (!isDirty) {
        action();
        return;
      }
      setConfirmRequest({
        title: '未保存の変更があります',
        message: '未保存の変更があります。破棄して移動しますか？',
        confirmLabel: '破棄して移動',
        tone: 'danger',
        onConfirm: action,
      });
    },
    [isDirty],
  );

  const selectNoteDirectly = useCallback(
    (noteId: string, transitionDirection?: NoteSwipeDirection) => {
      if (cancelledNotesRef.current.has(noteId)) return;
      void flushChecklistSave();
      lastDecryptedRef.current = null;
      savedBaselineRef.current = null;
      setIsNewDraft(false);
      setIsDirty(false);
      setDecryptError(null);
      setSelectedNoteId(noteId);
      setEditorViewMode('preview');
      setMobileView('editor');
      if (transitionDirection) {
        const seq = ++noteTransitionSeqRef.current;
        setNoteTransition({ noteId, direction: transitionDirection, seq });
      } else {
        setNoteTransition(null);
      }
    },
    [flushChecklistSave],
  );

  const handleSelectNote = (noteId: string) => {
    if (noteId === selectedNoteId && !isNewDraft) {
      setMobileView('editor');
      return;
    }
    runWithDirtyCheck(() => selectNoteDirectly(noteId));
  };

  const handleKeyboardSelectNote = useCallback(
    (noteId: string) => {
      if (isDirty || cancelledNotesRef.current.has(noteId)) return;
      if (noteId === selectedNoteId && !isNewDraft) return;

      void flushChecklistSave();
      lastDecryptedRef.current = null;
      savedBaselineRef.current = null;
      setIsNewDraft(false);
      setDecryptError(null);
      setSelectedNoteId(noteId);
      setEditorViewMode('preview');
      setNoteTransition(null);
    },
    [isDirty, selectedNoteId, isNewDraft, flushChecklistSave],
  );

  const createNewDirectly = useCallback(
    (initial?: { title?: string; body?: string }) => {
      void flushChecklistSave();
      decryptSeqRef.current += 1;
      lastDecryptedRef.current = null;
      savedBaselineRef.current = EMPTY_DRAFT_SNAPSHOT;
      const initialTitle = initial?.title ?? '';
      const initialBody = initial?.body ?? '';
      setListMode('active');
      setSelectedNoteId(null);
      setIsNewDraft(true);
      setEditorViewMode('edit');
      setNoteTransition(null);
      setDraftTitle(initialTitle);
      setDraftTags([]);
      setDraftBody(initialBody);
      setDraftIsPinned(false);
      setDecryptError(null);
      setIsDecrypting(false);
      setIsDirty(
        hasDraftChanges({
          isNewDraft: true,
          baseline: EMPTY_DRAFT_SNAPSHOT,
          draft: {
            title: initialTitle,
            tags: [],
            body: initialBody,
            isPinned: false,
          },
        }),
      );
      setMobileView('editor');
    },
    [flushChecklistSave],
  );

  const handleCreateNew = useCallback(() => {
    runWithDirtyCheck(() => createNewDirectly());
  }, [runWithDirtyCheck, createNewDirectly]);

  const handleListModeChange = useCallback(
    (nextMode: NoteListMode) => {
      if (nextMode === listMode) return;
      runWithDirtyCheck(() => {
        void flushChecklistSave();
        decryptSeqRef.current += 1;
        lastDecryptedRef.current = null;
        savedBaselineRef.current = null;
        setListMode(nextMode);
        setSelectedNoteId(null);
        setIsNewDraft(false);
        setEditorViewMode('preview');
        setNoteTransition(null);
        setDraftTitle('');
        setDraftTags([]);
        setDraftBody('');
        setDraftIsPinned(false);
        setIsDirty(false);
        setDecryptError(null);
        setIsDecrypting(false);
        setSearchQuery('');
        setSelectedTag(null);
        setMobileView('list');
      });
    },
    [listMode, runWithDirtyCheck, flushChecklistSave],
  );

  const handleRestoreNote = useCallback(
    async (noteId: string) => {
      if (!user) return;
      setNotesError(null);
      try {
        await restoreNote(user.uid, noteId);
        if (noteId === selectedNoteId && listMode === 'trash') {
          lastDecryptedRef.current = null;
          savedBaselineRef.current = null;
          setSelectedNoteId(null);
          setIsNewDraft(false);
          setEditorViewMode('preview');
          setDraftTitle('');
          setDraftTags([]);
          setDraftBody('');
          setDraftIsPinned(false);
          setIsDirty(false);
          setMobileView('list');
        }
        pushToast('メモを復元しました', 'success');
      } catch {
        setNotesError('メモの復元に失敗しました。');
      }
    },
    [user, selectedNoteId, listMode, pushToast],
  );

  const executeDeleteNote = useCallback(
    async (deletingId: string) => {
      if (!user) return;
      if (checklistPendingRef.current?.noteId === deletingId) {
        cancelChecklistSave();
      }
      setNotesError(null);
      try {
        await softDeleteNote(user.uid, deletingId);
        if (deletingId === selectedNoteId) {
          lastDecryptedRef.current = null;
          savedBaselineRef.current = null;
          setSelectedNoteId(null);
          setIsNewDraft(false);
          setEditorViewMode('preview');
          setDraftTitle('');
          setDraftTags([]);
          setDraftBody('');
          setDraftIsPinned(false);
          setIsDirty(false);
          setMobileView('list');
        }
        pushToast('ゴミ箱へ移動しました', 'info', {
          action: {
            label: '元に戻す',
            onClick: () => void handleRestoreNote(deletingId),
          },
        });
      } catch {
        setNotesError('メモのゴミ箱移動に失敗しました。');
      }
    },
    [user, selectedNoteId, pushToast, cancelChecklistSave, handleRestoreNote],
  );

  const requestDeleteNote = useCallback(
    (noteId: string, noteTitle: string) => {
      setConfirmRequest({
        title: 'ゴミ箱へ移動しますか？',
        targetNoteId: noteId,
        message: (
          <>
            「<strong>{noteTitle || '無題のメモ'}</strong>」をゴミ箱へ移動します。あとからゴミ箱から復元できます。
          </>
        ),
        confirmLabel: 'ゴミ箱へ移動',
        tone: 'danger',
        onConfirm: () => void executeDeleteNote(noteId),
      });
    },
    [executeDeleteNote],
  );

  const executePermanentDeleteNote = useCallback(
    async (deletingId: string) => {
      if (!user) return;
      if (checklistPendingRef.current?.noteId === deletingId) {
        cancelChecklistSave();
      }
      setNotesError(null);
      try {
        await permanentlyDeleteNote(user.uid, deletingId);
        if (deletingId === selectedNoteId) {
          lastDecryptedRef.current = null;
          savedBaselineRef.current = null;
          setSelectedNoteId(null);
          setIsNewDraft(false);
          setEditorViewMode('preview');
          setDraftTitle('');
          setDraftTags([]);
          setDraftBody('');
          setDraftIsPinned(false);
          setIsDirty(false);
          setMobileView('list');
        }
        pushToast('メモを完全に削除しました', 'info');
      } catch {
        setNotesError('メモの完全削除に失敗しました。');
      }
    },
    [user, selectedNoteId, pushToast, cancelChecklistSave],
  );

  const requestPermanentDeleteNote = useCallback(
    (noteId: string, noteTitle: string) => {
      setConfirmRequest({
        title: '完全に削除しますか？',
        targetNoteId: noteId,
        message: (
          <>
            「<strong>{noteTitle || '無題のメモ'}</strong>」を完全に削除します。この操作は取り消せません。
          </>
        ),
        confirmLabel: '完全に削除',
        tone: 'danger',
        onConfirm: () => void executePermanentDeleteNote(noteId),
      });
    },
    [executePermanentDeleteNote],
  );

  const executeEmptyTrash = useCallback(async () => {
    if (!user || trashedNotes.length === 0) return;
    const targetIds = trashedNotes.map((n) => n.id);
    setNotesError(null);
    try {
      await emptyTrash(user.uid, targetIds);
      if (selectedNoteId && targetIds.includes(selectedNoteId)) {
        lastDecryptedRef.current = null;
        savedBaselineRef.current = null;
        setSelectedNoteId(null);
        setIsNewDraft(false);
        setEditorViewMode('preview');
        setDraftTitle('');
        setDraftTags([]);
        setDraftBody('');
        setDraftIsPinned(false);
        setIsDirty(false);
        setMobileView('list');
      }
      pushToast('ゴミ箱を空にしました', 'info');
    } catch {
      setNotesError('ゴミ箱を空にできませんでした。');
    }
  }, [user, trashedNotes, selectedNoteId, pushToast]);

  const requestEmptyTrash = useCallback(() => {
    if (trashedNotes.length === 0) return;
    setConfirmRequest({
      title: 'ゴミ箱を空にしますか？',
      message: `ゴミ箱内の ${trashedNotes.length} 件のメモをすべて完全に削除します。この操作は取り消せません。`,
      confirmLabel: 'すべて完全に削除',
      tone: 'danger',
      onConfirm: () => void executeEmptyTrash(),
    });
  }, [trashedNotes.length, executeEmptyTrash]);

  const handleManualRefresh = async () => {
    if (!user || isRefreshing) return;
    const editSession = editorSessionRef.current;
    setIsRefreshing(true);
    setNotesError(null);
    try {
      const latest = await refreshNotesOnce(user.uid);
      if (editorSessionRef.current !== editSession) return;
      setNotes(latest.filter(({ id }) => !cancelledNotesRef.current.has(id)));
      pushToast('最新のメモを取得しました', 'success');
    } catch {
      if (editorSessionRef.current === editSession) setNotesError('最新の同期取得に失敗しました。');
    } finally {
      if (editorSessionRef.current === editSession) setIsRefreshing(false);
    }
  };

  const handleLockNow = () => {
    stopLineImport();
    lineOrderNotesRef.current = null;
    void flushChecklistSave();
    editorSessionRef.current += 1;
    decryptSeqRef.current += 1;
    savingNoteRef.current = null;
    setIsSaving(false);
    setIsDecrypting(false);
    setIsRefreshing(false);
    setChecklistPendingNoteId(null);
    void clearCachedDek(user?.uid);
    lastDecryptedRef.current = null;
    savedBaselineRef.current = null;
    setDek(null);
    setRememberDevice(false);
    setNotes([]);
    setListMode('active');
    setSelectedNoteId(null);
    setIsNewDraft(false);
    setEditorViewMode('preview');
    setNoteTransition(null);
    setDraftTitle('');
    setDraftTags([]);
    setDraftBody('');
    setDraftIsPinned(false);
    setIsDirty(false);
    setMobileView('list');
    setSettingsOpen(false);
    setConfirmRequest(null);
    setToasts([]);
  };

  const handleRememberDeviceChange = useCallback(
    async (enabled: boolean) => {
      if (!user) return;
      if (enabled) {
        if (!dek) return;
        const ok = await saveCachedDek(user.uid, dek);
        setRememberDevice(ok);
      } else {
        await clearCachedDek(user.uid);
        setRememberDevice(false);
      }
    },
    [user, dek],
  );

  const handleSignOut = () => {
    authSeqRef.current += 1;
    clearStoredLaunchIntent();
    clearLineLaunch();
    setPendingLaunchIntent(null);
    void secureSignOut(clearSessionState);
  };

  const allTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const note of activeNotes) {
      for (const tag of note.tags) {
        tagSet.add(tag);
      }
    }
    return Array.from(tagSet).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [activeNotes]);

  const isFiltering = Boolean(searchQuery.trim() || selectedTag);

  const filterNote = useCallback(
    (note: NoteListItem) => {
      if (listMode === 'active' && selectedTag && !note.tags.includes(selectedTag)) {
        return false;
      }
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      const titleMatch = note.title.toLowerCase().includes(q);
      const tagMatch = note.tags.some((t) => t.toLowerCase().includes(q));
      return titleMatch || tagMatch;
    },
    [listMode, searchQuery, selectedTag],
  );

  const filteredPinnedNotes = useMemo(
    () => allPinnedNotes.filter(filterNote),
    [allPinnedNotes, filterNote],
  );

  const filteredUnpinnedNotes = useMemo(
    () => allUnpinnedNotes.filter(filterNote),
    [allUnpinnedNotes, filterNote],
  );

  const filteredTrashedNotes = useMemo(
    () => trashedNotes.filter(filterNote),
    [trashedNotes, filterNote],
  );

  const orderedVisibleNotes = useMemo(
    () =>
      listMode === 'trash'
        ? filteredTrashedNotes
        : [...filteredPinnedNotes, ...filteredUnpinnedNotes],
    [listMode, filteredTrashedNotes, filteredPinnedNotes, filteredUnpinnedNotes],
  );

  const noteNeighbors = useMemo(
    () => getNoteNeighbors(orderedVisibleNotes, isNewDraft ? null : selectedNoteId),
    [orderedVisibleNotes, isNewDraft, selectedNoteId],
  );

  const handleNavigateAdjacentNote = useCallback(
    (direction: NoteSwipeDirection) => {
      const targetNote =
        direction === 'prev' ? noteNeighbors.prevNote : noteNeighbors.nextNote;
      if (!targetNote) {
        return;
      }
      runWithDirtyCheck(() => selectNoteDirectly(targetNote.id, direction));
    },
    [noteNeighbors.prevNote, noteNeighbors.nextNote, runWithDirtyCheck, selectNoteDirectly],
  );

  const handleTogglePinNote = useCallback(
    async (noteId: string) => {
      if (!user) return;
      const target = notes.find((n) => n.id === noteId);
      if (!target) return;

      const nextPinned = !target.isPinned;
      const destinationSection = nextPinned ? allPinnedNotes : allUnpinnedNotes;
      const nextSortOrder = computeTopSortOrder(destinationSection);

      if (noteId === selectedNoteId && !isNewDraft) {
        setDraftIsPinned(nextPinned);
      }
      if (checklistPendingRef.current?.noteId === noteId) {
        checklistPendingRef.current.isPinned = nextPinned;
        checklistPendingRef.current.sortOrder = nextSortOrder;
      }

      setNotesError(null);
      try {
        await updateNotePinState(user.uid, noteId, nextPinned, nextSortOrder);
        pushToast(nextPinned ? 'ピン止めしました' : 'ピン止めを解除しました', 'info');
      } catch {
        if (noteId === selectedNoteId && !isNewDraft) {
          setDraftIsPinned(target.isPinned);
        }
        setNotesError('ピン止め状態の更新に失敗しました。');
      }
    },
    [user, notes, allPinnedNotes, allUnpinnedNotes, selectedNoteId, isNewDraft, pushToast],
  );

  const handleToggleEditorPin = useCallback(() => {
    if (isNewDraft) {
      const nextPinned = !draftIsPinned;
      setDraftIsPinned(nextPinned);
      setIsDirty(
        hasDraftChanges({
          isNewDraft: true,
          baseline: savedBaselineRef.current,
          draft: {
            title: draftTitle,
            tags: draftTags,
            body: draftBody,
            isPinned: nextPinned,
          },
        }),
      );
      return;
    }
    if (selectedNoteId) {
      void handleTogglePinNote(selectedNoteId);
    }
  }, [isNewDraft, draftIsPinned, draftTitle, draftTags, draftBody, selectedNoteId, handleTogglePinNote]);

  const clearNewDraftToList = useCallback((afterLeave?: () => void) => {
    decryptSeqRef.current += 1;
    lastDecryptedRef.current = null;
    savedBaselineRef.current = null;
    setSelectedNoteId(null);
    setIsNewDraft(false);
    setEditorViewMode('preview');
    setDraftTitle('');
    setDraftTags([]);
    setDraftBody('');
    setDraftIsPinned(false);
    setIsDirty(false);
    setDecryptError(null);
    setIsDecrypting(false);
    setMobileView('list');
    afterLeave?.();
  }, []);

  const handleBackToList = useCallback(
    (afterLeave?: () => void) => {
      if (!isDirty) {
        if (isNewDraft) {
          clearNewDraftToList(afterLeave);
        } else {
          void flushChecklistSave();
          setEditorViewMode('preview');
          setMobileView('list');
          afterLeave?.();
        }
        return;
      }

      const discardAndLeave = () => {
        if (isNewDraft) {
          clearNewDraftToList(afterLeave);
          return;
        }
        cancelChecklistSave();
        const baseline = savedBaselineRef.current;
        if (baseline) {
          setDraftTitle(baseline.title);
          setDraftTags([...baseline.tags]);
          setDraftBody(baseline.body);
        }
        lastDecryptedRef.current = null;
        setIsDirty(false);
        setEditorViewMode('preview');
        setMobileView('list');
        afterLeave?.();
      };

      if (!decryptError && !isDecrypting && !isSaving) {
        setConfirmRequest({
          title: '未保存の変更があります',
          message: '未保存の変更があります。一覧に戻る前に保存しますか？',
          cancelLabel: '編集を続ける',
          secondaryActionLabel: '破棄して一覧へ',
          secondaryActionTone: 'danger-outline',
          onSecondaryAction: discardAndLeave,
          confirmLabel: '保存して一覧へ',
          tone: 'primary',
          onConfirm: () => {
            void handleSaveNote({ source: 'manual' }).then((saved) => {
              if (saved) {
                setEditorViewMode('preview');
                setMobileView('list');
                afterLeave?.();
              }
            });
          },
        });
      } else {
        setConfirmRequest({
          title: '未保存の変更があります',
          message: '未保存の変更があります。破棄して一覧に戻りますか？',
          cancelLabel: '編集を続ける',
          confirmLabel: '破棄して一覧へ',
          tone: 'danger',
          onConfirm: discardAndLeave,
        });
      }
    },
    [
      isDirty,
      isNewDraft,
      decryptError,
      isDecrypting,
      isSaving,
      clearNewDraftToList,
      flushChecklistSave,
      cancelChecklistSave,
      handleSaveNote,
    ],
  );

  const handleReorderNotes = useCallback(
    async (section: 'pinned' | 'unpinned', activeId: string, overId: string) => {
      if (!user || isFiltering) return;
      const sectionNotes = section === 'pinned' ? allPinnedNotes : allUnpinnedNotes;
      const plan = computeReorderUpdate(sectionNotes, activeId, overId);
      if (!plan) return;

      setNotesError(null);
      try {
        await updateNoteSortOrders(user.uid, plan.updates);
      } catch {
        setNotesError('メモの並び替えの保存に失敗しました。');
      }
    },
    [user, isFiltering, allPinnedNotes, allUnpinnedNotes],
  );

  const anyPendingWrites = useMemo(
    () => notes.some((n) => n.hasPendingWrites),
    [notes],
  );

  const hasSelection = Boolean(selectedNoteId || isNewDraft);
  const isSelectedNoteTrashed = Boolean(selectedNote?.isDeleted && !isNewDraft);
  const isUnlocked = Boolean(user && keyDoc && dek);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(min-width: 1024px)');
    const syncSplitCapability = () => {
      setCanSplitView(mq.matches);
      if (!mq.matches) {
        setEditorViewMode((prev) => (prev === 'split' ? 'edit' : prev));
      }
    };
    syncSplitCapability();
    mq.addEventListener('change', syncSplitCapability);
    return () => mq.removeEventListener('change', syncSplitCapability);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(max-width: 767px)');
    const syncMobileViewport = () => {
      setIsMobileViewport(mq.matches);
    };
    syncMobileViewport();
    mq.addEventListener('change', syncMobileViewport);
    return () => mq.removeEventListener('change', syncMobileViewport);
  }, []);

  useEffect(() => {
    if (!isDirty && !isChecklistSavePending) {
      return;
    }
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty, isChecklistSavePending]);

  useEffect(() => {
    if (!isUnlocked || !pendingLaunchIntent) {
      return;
    }

    const intent = pendingLaunchIntent;
    setPendingLaunchIntent(null);
    clearStoredLaunchIntent();

    if (intent.type === 'new') {
      createNewDirectly();
    } else {
      createNewDirectly({ title: intent.title, body: intent.body });
      pushToast('共有されたテキストを下書きに取り込みました', 'info');
    }
  }, [isUnlocked, pendingLaunchIntent, createNewDirectly, pushToast]);

  useEffect(() => {
    if (!isUnlocked) {
      return;
    }

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement;
      const isEditableFocused =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement ||
        Boolean(active instanceof HTMLElement && active.isContentEditable);

      const action = matchAppShortcut(e, {
        hasOpenModal:
          settingsOpen ||
          helpOpen ||
          confirmRequest !== null ||
          Boolean(document.querySelector('dialog:modal')),
        hasSelection: hasSelection && !isSelectedNoteTrashed,
        isSearchFocused: active === searchInputRef.current,
        hasSearchQuery: Boolean(searchQuery),
        isEditableFocused,
      });

      if (!action) {
        return;
      }

      if (action === 'save') {
        e.preventDefault();
        void handleSaveNote({ source: 'manual' });
      } else if (action === 'focus-search') {
        e.preventDefault();
        const isMobileViewport =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(max-width: 767px)').matches;
        if (isMobileViewport && mobileView === 'editor') {
          handleBackToList(() => {
            setSidebarCollapsed(false);
            window.requestAnimationFrame(() => {
              searchInputRef.current?.focus();
              searchInputRef.current?.select();
            });
          });
        } else {
          setSidebarCollapsed(false);
          setMobileView('list');
          window.requestAnimationFrame(() => {
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
          });
        }
      } else if (action === 'toggle-view-mode') {
        e.preventDefault();
        handleViewModeChange(editorViewMode === 'preview' ? 'edit' : 'preview');
      } else if (action === 'new-note') {
        e.preventDefault();
        handleCreateNew();
      } else if (action === 'clear-search') {
        e.preventDefault();
        setSearchQuery('');
      } else if (action === 'open-help') {
        e.preventDefault();
        setHelpOpen(true);
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [
    isUnlocked,
    settingsOpen,
    helpOpen,
    confirmRequest,
    hasSelection,
    isSelectedNoteTrashed,
    searchQuery,
    editorViewMode,
    mobileView,
    handleSaveNote,
    handleCreateNew,
    handleViewModeChange,
    handleBackToList,
  ]);

  const renderWithUpdateBanner = (
    content: ReactNode,
    options?: { hasEditorActionBar?: boolean },
  ) => (
    <>
      {content}
      <ToastContainer
        toasts={toasts}
        suppressForModal={settingsOpen || helpOpen || confirmRequest !== null}
        hasUpdateBanner={needRefresh}
        hasEditorActionBar={Boolean(options?.hasEditorActionBar)}
        onDismiss={dismissToast}
      />
      <UpdateBanner
        visible={needRefresh}
        isUpdating={isUpdatingApp}
        hasEditorActionBar={Boolean(options?.hasEditorActionBar)}
        onUpdate={() => void handleApplyAppUpdate()}
        onDismiss={() => setNeedRefresh(false)}
      />
    </>
  );

  if (!authReady || keyLoading) {
    return renderWithUpdateBanner(
      <main className="center-screen">
        <div className="auth-card" style={{ textAlign: 'center' }}>
          <p style={{ margin: 0 }}>読み込み中...</p>
        </div>
      </main>,
    );
  }

  if (!user) {
    return renderWithUpdateBanner(<LoginScreen lineLinkPending={Boolean(lineLaunch)} />);
  }

  if (keyError) {
    return renderWithUpdateBanner(
      <main className="center-screen">
        <section className="auth-card">
          <div className="alert alert-error" role="alert">
            <span>{keyError}</span>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            再読み込み
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleSignOut}>
            ログアウト
          </button>
        </section>
      </main>,
    );
  }

  if (!keyDoc) {
    return renderWithUpdateBanner(
      <SetupEncryptionScreen
        uid={user.uid}
        userEmail={user.email}
        onComplete={(sessionDek, createdDoc) => {
          setKeyDoc(createdDoc);
          setDek(sessionDek);
        }}
        onSignOut={handleSignOut}
      />,
    );
  }

  if (!dek) {
    return renderWithUpdateBanner(
      <UnlockScreen
        uid={user.uid}
        userEmail={user.email}
        keyDoc={keyDoc}
        onUnlock={(unlockedDek, { rememberDevice: nextRemember, updatedKeyDoc }) => {
          if (updatedKeyDoc) setKeyDoc(updatedKeyDoc);
          setDek(unlockedDek);
          if (nextRemember) {
            setRememberDevice(true);
            void saveCachedDek(user.uid, unlockedDek).then((ok) => {
              if (!ok) setRememberDevice(false);
            });
          } else {
            setRememberDevice(false);
            void clearCachedDek(user.uid);
          }
        }}
        onSignOut={handleSignOut}
        lineLinkPending={Boolean(lineLaunch)}
        lineSettings={lineEnabled && (
          lineIntegration.status === 'linked' || lineIntegration.status === 'unlinked' || lineIntegration.status === 'error'
        ) && (
          <LineIntegrationSettings key={user.uid} uid={user.uid} isOnline={isOnline} integration={lineIntegration} />
        )}
      />,
    );
  }

  const currentEditorSession = editorSessionRef.current;
  return renderWithUpdateBanner(
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <button
            type="button"
            className="btn btn-secondary btn-icon desktop-only"
            onClick={toggleSidebarCollapsed}
            aria-expanded={!sidebarCollapsed}
            aria-label={sidebarCollapsed ? 'サイドバーを表示' : 'サイドバーを折りたたむ'}
            title={sidebarCollapsed ? 'サイドバーを表示' : 'サイドバーを折りたたむ'}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
          <Lock size={18} aria-hidden="true" style={{ color: 'var(--color-brand)', flexShrink: 0 }} />
          <span className="app-logo-text">Secure Sync Memo</span>
          <SyncStatusBadge
            isOnline={isOnline}
            isDirty={isDirty}
            isSaving={isSaving}
            hasPendingWrites={anyPendingWrites || isChecklistSavePending}
          />
        </div>

        <div className="app-header-right">
          <button
            type="button"
            className="btn btn-secondary btn-icon"
            onClick={handleManualRefresh}
            disabled={isRefreshing || !isOnline}
            aria-label="手動で最新を取得"
            title="手動で最新を取得"
          >
            <RefreshCw size={17} className={isRefreshing ? 'spin' : undefined} />
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-icon"
            onClick={handleLockNow}
            aria-label="ロック"
            title="今すぐロック"
          >
            <Lock size={17} />
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-icon"
            onClick={() => setHelpOpen(true)}
            aria-label="ショートカットと操作ヘルプ"
            title="ショートカットと操作ヘルプ (?)"
          >
            <HelpCircle size={17} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-icon"
            onClick={() => setSettingsOpen(true)}
            aria-label="設定"
            title="設定・セキュリティ"
          >
            <Settings size={17} />
          </button>
        </div>
      </header>

      {notesError && (
        <div className="alert alert-error" role="alert" style={{ margin: '0.5rem 1rem 0' }}>
          <span>{notesError}</span>
        </div>
      )}

      <main
        className="workspace"
        data-mobile-view={mobileView}
        data-sidebar-collapsed={sidebarCollapsed ? 'true' : undefined}
      >
        <NoteList
          listMode={listMode}
          pinnedNotes={filteredPinnedNotes}
          unpinnedNotes={filteredUnpinnedNotes}
          trashedNotes={filteredTrashedNotes}
          trashCount={trashedNotes.length}
          selectedNoteId={selectedNoteId}
          searchQuery={searchQuery}
          selectedTag={selectedTag}
          allTags={allTags}
          canReorder={!isFiltering}
          searchInputRef={searchInputRef}
          onListModeChange={handleListModeChange}
          onSearchChange={setSearchQuery}
          onSelectTag={setSelectedTag}
          onSelectNote={handleSelectNote}
          onKeyboardSelectNote={handleKeyboardSelectNote}
          onCreateNew={handleCreateNew}
          onTogglePin={(noteId) => void handleTogglePinNote(noteId)}
          onDeleteRequestNote={(note) => requestDeleteNote(note.id, note.title)}
          onRestoreNote={(noteId) => void handleRestoreNote(noteId)}
          onPermanentDeleteRequestNote={(note) =>
            requestPermanentDeleteNote(note.id, note.title)
          }
          onEmptyTrashRequest={requestEmptyTrash}
          onReorderNotes={(section, activeId, overId) =>
            void handleReorderNotes(section, activeId, overId)
          }
        />

        <NoteEditor
          hasSelection={hasSelection}
          noteId={selectedNoteId}
          isNewDraft={isNewDraft}
          isPinned={draftIsPinned}
          isTrashView={listMode === 'trash'}
          isTrashedNote={isSelectedNoteTrashed}
          canSplitView={canSplitView}
          isMobileViewport={isMobileViewport}
          hasOpenModal={settingsOpen || helpOpen || confirmRequest !== null}
          noteNavigation={
            noteNeighbors.index >= 0
              ? {
                  currentIndex: noteNeighbors.index,
                  total: noteNeighbors.total,
                  hasPrev: noteNeighbors.prevNote !== null,
                  hasNext: noteNeighbors.nextNote !== null,
                }
              : null
          }
          transitionDirection={
            noteTransition && noteTransition.noteId === selectedNoteId
              ? noteTransition.direction
              : null
          }
          transitionKey={
            noteTransition && noteTransition.noteId === selectedNoteId ? noteTransition.seq : 0
          }
          viewMode={editorViewMode}
          title={draftTitle}
          tags={draftTags}
          allTags={allTags}
          body={draftBody}
          createdAt={selectedNote?.createdAt ?? null}
          updatedAt={selectedNote?.updatedAt ?? null}
          isDirty={isDirty}
          isSaving={isSaving}
          isDecrypting={isDecrypting}
          decryptError={decryptError}
          onViewModeChange={handleViewModeChange}
          onTitleChange={(value) => {
            setDraftTitle(value);
            setIsDirty(
              hasDraftChanges({
                isNewDraft,
                baseline: savedBaselineRef.current,
                draft: {
                  title: value,
                  tags: draftTags,
                  body: draftBody,
                  isPinned: draftIsPinned,
                },
              }),
            );
          }}
          onTagsChange={(nextTags) => {
            setDraftTags(nextTags);
            setIsDirty(
              hasDraftChanges({
                isNewDraft,
                baseline: savedBaselineRef.current,
                draft: {
                  title: draftTitle,
                  tags: nextTags,
                  body: draftBody,
                  isPinned: draftIsPinned,
                },
              }),
            );
          }}
          onBodyChange={(value) => {
            setDraftBody(value);
            setIsDirty(
              hasDraftChanges({
                isNewDraft,
                baseline: savedBaselineRef.current,
                draft: {
                  title: draftTitle,
                  tags: draftTags,
                  body: value,
                  isPinned: draftIsPinned,
                },
              }),
            );
          }}
          onToggleChecklistLine={handleToggleChecklistLine}
          onCopyBody={() => void handleCopyBody()}
          onTogglePin={handleToggleEditorPin}
          onSave={() => void handleSaveNote({ source: 'manual' })}
          onDeleteRequest={() => {
            if (selectedNoteId) {
              requestDeleteNote(selectedNoteId, draftTitle || selectedNote?.title || '');
            }
          }}
          onRestore={() => {
            if (selectedNoteId) {
              void handleRestoreNote(selectedNoteId);
            }
          }}
          onPermanentDeleteRequest={() => {
            if (selectedNoteId) {
              requestPermanentDeleteNote(
                selectedNoteId,
                draftTitle || selectedNote?.title || '',
              );
            }
          }}
          onBackToActiveList={() => handleListModeChange('active')}
          onBackToList={() => handleBackToList()}
          onCreateNew={handleCreateNew}
          onNavigateNote={handleNavigateAdjacentNote}
        />
      </main>

      <ConfirmDialog
        open={confirmRequest !== null}
        title={confirmRequest?.title ?? ''}
        message={confirmRequest?.message ?? ''}
        confirmLabel={confirmRequest?.confirmLabel ?? '実行'}
        cancelLabel={confirmRequest?.cancelLabel}
        tone={confirmRequest?.tone ?? 'danger'}
        secondaryActionLabel={confirmRequest?.secondaryActionLabel}
        secondaryActionTone={confirmRequest?.secondaryActionTone}
        onSecondaryAction={confirmRequest?.onSecondaryAction}
        onConfirm={() => confirmRequest?.onConfirm()}
        onClose={() => setConfirmRequest(null)}
      />

      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />

      <SettingsDialog
        open={settingsOpen}
        uid={user.uid}
        userEmail={user.email}
        keyDoc={keyDoc}
        syncMode={syncMode}
        rememberDevice={rememberDevice}
        onSyncModeChange={handleSyncModeChange}
        onRememberDeviceChange={(enabled) => void handleRememberDeviceChange(enabled)}
        onKeyDocUpdated={(updated) => setKeyDoc(updated)}
        onLockNow={handleLockNow}
        onSignOut={handleSignOut}
        onClose={closeSettings}
        lineSettings={lineEnabled && (
          <LineIntegrationSettings key={user.uid} uid={user.uid} dek={dek} isOnline={isOnline}
            integration={lineIntegration} launch={lineLaunch} onClearLaunch={clearLineLaunch}
            isSessionCurrent={() => editorSessionRef.current === currentEditorSession && auth.currentUser?.uid === user.uid} />
        )}
      />
    </div>,
    { hasEditorActionBar: isMobileViewport && mobileView === 'editor' && hasSelection },
  );
}

export default App;
