import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Timestamp } from 'firebase/firestore';
import type { LineConfig } from '../../functions/lineData.ts';
import { auth, db } from '../lib/firebase';
import {
  createLineEntryImporter, fetchLineInbox, subscribeLineCancellations, subscribeLineConfig, subscribeLineInbox,
} from '../lib/lineInbox';
import { startLineImportQueue, type LineImportReport } from '../lib/lineImportQueue';
import { computeTopSortOrder, type OrderableNote } from '../lib/noteOrdering';

interface Options {
  uid: string | null;
  dek: CryptoKey | null;
  getNotes: () => readonly (OrderableNote & { isDeleted: boolean })[];
  onImported: (count: number) => void;
  onCancelled: (ids: string[], notify: boolean) => void;
}

const empty: LineImportReport = { ids: null, issue: null };

export function useLineInboxImport({ uid, dek, getNotes, onImported, onCancelled }: Options) {
  const [settings, setSettings] = useState<{
    uid: string;
    config: LineConfig<Timestamp> | null;
    failed: boolean;
  }>();
  const [progress, setProgress] = useState<{
    session: object; report: LineImportReport; lastCount: number;
  }>();
  const [receiptError, setReceiptError] = useState<object>();
  const stopQueue = useRef<(() => void) | null>(null);
  const stopReceipts = useRef<(() => void) | null>(null);
  const serial = useRef<Promise<void>>(Promise.resolve());
  const knownReceiptUid = useRef<string | null>(null);
  const current = settings?.uid === uid ? settings : undefined;
  const status = current?.config?.status;
  const keyId = current?.config?.keyId;
  const iv = current?.config?.privateKeyIv;
  const ciphertext = current?.config?.privateKeyCiphertext;
  const hasHistory = Boolean(status);
  // Keep view state scoped to a key session without retaining the CryptoKey in that state.
  const importSession = useMemo(() => ({}), [uid, dek, status, keyId, iv, ciphertext, current?.failed]);
  const receiptSession = useMemo(() => ({}), [uid, dek, hasHistory]);

  useEffect(() => {
    knownReceiptUid.current = null;
    if (!uid) return;
    let active = true;
    const unsubscribe = subscribeLineConfig(db, uid, (config, fromCache) => {
      if (active && (config || !fromCache)) setSettings({ uid, config, failed: false });
    }, () => {
      if (active) setSettings((previous) => ({
        uid, config: previous?.uid === uid ? previous.config : null, failed: true,
      }));
    });
    return () => { active = false; unsubscribe(); };
  }, [uid]);

  const stop = useCallback(() => {
    stopQueue.current?.();
    stopReceipts.current?.();
  }, []);

  useEffect(() => {
    if (!uid || !dek || !status || keyId === undefined || iv === undefined || ciphertext === undefined ||
        current?.failed) return;
    const importer = createLineEntryImporter(db, uid, dek, {
      keyId, privateKeyIv: iv, privateKeyCiphertext: ciphertext,
    });
    let lastSortOrder: number | undefined;
    const isOwner = () => auth.currentUser?.uid === uid;
    function update(report: LineImportReport) {
      if (!isOwner()) return;
      setProgress((previous) => ({
        session: importSession, report,
        lastCount: previous?.session === importSession ? previous.lastCount : 0,
      }));
    }
    const queue = startLineImportQueue({
      linked: status === 'linked',
      fetch: () => fetchLineInbox(db, uid),
      subscribe: (accept, failed) => subscribeLineInbox(db, uid, accept, failed),
      importEntry: async (entry, isActive) => {
        const unpinned: OrderableNote[] = getNotes().filter((note) => !note.isPinned && !note.isDeleted);
        if (lastSortOrder !== undefined) {
          unpinned.push({ id: '', isPinned: false, sortOrder: lastSortOrder, updatedAt: null });
        }
        const sortOrder = computeTopSortOrder(unpinned);
        const result = await importer(entry, sortOrder, isActive);
        if (result === 'imported') lastSortOrder = sortOrder;
        return result;
      },
      publish: (report) => update(report),
      imported: (count) => {
        if (!isOwner()) return;
        setProgress((previous) => ({
          session: importSession,
          report: previous?.session === importSession ? previous.report : empty,
          lastCount: count,
        }));
        onImported(count);
      },
      enqueue(run) {
        serial.current = serial.current.then(run, run);
      },
      online: () => navigator.onLine && isOwner(),
    });
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') queue.refresh();
    };
    window.addEventListener('online', queue.refresh);
    document.addEventListener('visibilitychange', refreshVisible);
    const stopThisQueue = () => {
      if (stopQueue.current === stopThisQueue) stopQueue.current = null;
      queue.stop();
      window.removeEventListener('online', queue.refresh);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
    stopQueue.current = stopThisQueue;
    return stopThisQueue;
  }, [uid, dek, status, keyId, iv, ciphertext, current?.failed, importSession, getNotes, onImported]);

  useEffect(() => {
    if (!uid || !dek || !hasHistory) return;
    let active = true;
    const unsubscribe = subscribeLineCancellations(db, uid, (ids, fromCache) => {
      if (!active || auth.currentUser?.uid !== uid) return;
      onCancelled(ids, knownReceiptUid.current === uid);
      if (!fromCache) knownReceiptUid.current = uid;
    }, () => {
      if (active) setReceiptError(receiptSession);
    });
    const stopThisSubscription = () => {
      if (stopReceipts.current === stopThisSubscription) stopReceipts.current = null;
      active = false;
      unsubscribe();
    };
    stopReceipts.current = stopThisSubscription;
    return stopThisSubscription;
  }, [uid, dek, hasHistory, receiptSession, onCancelled]);

  const report = progress?.session === importSession ? progress : undefined;
  return {
    status: current?.failed ? 'error' as const : current ? status ?? 'unset' as const : 'loading' as const,
    inboxIds: report?.report.ids ?? null,
    issue: receiptError === receiptSession ? 'blocked' as const : report?.report.issue ?? null,
    lastCount: report?.lastCount ?? 0,
    stop,
  };
}
