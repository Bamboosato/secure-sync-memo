import {
  Timestamp, collection, doc, getDocFromServer, getDocsFromServer, onSnapshot, query, runTransaction, serverTimestamp, where,
  type DocumentData, type Firestore, type QuerySnapshot,
} from 'firebase/firestore';
import { lineNoteId, linePaths, type LineConfig, type LineInbox } from '../../functions/lineData.ts';
import { decryptLineInbox, openLinePrivateKey } from './lineCrypto';
import { convertLineMessage } from './lineMessage';
import { createLineNoteDoc } from './notes';

export interface InboxEntry {
  id: string;
  message: LineInbox<Timestamp> | null;
}

export type ImportResult = 'imported' | 'gone' | 'conflict' | 'stopped';

function readMessage(value: DocumentData): LineInbox<Timestamp> | null {
  const { version, keyId, wrappedKey, iv, ciphertext, receivedAt } = value;
  if (typeof version !== 'number' || typeof keyId !== 'string' || typeof wrappedKey !== 'string' ||
      typeof iv !== 'string' || typeof ciphertext !== 'string' || !(receivedAt instanceof Timestamp)) {
    return null;
  }
  return { version, keyId, wrappedKey, iv, ciphertext, receivedAt };
}

function inboxEntries(snapshot: QuerySnapshot): InboxEntry[] {
  return snapshot.docs.map((entry) => ({ id: entry.id, message: readMessage(entry.data()) })).sort((a, b) => {
    const at = a.message?.receivedAt;
    const bt = b.message?.receivedAt;
    return (at?.seconds ?? Infinity) - (bt?.seconds ?? Infinity) ||
      (at?.nanoseconds ?? 0) - (bt?.nanoseconds ?? 0) ||
      a.id.localeCompare(b.id);
  });
}

export function fetchLineInbox(db: Firestore, uid: string): Promise<InboxEntry[]> {
  return getDocsFromServer(collection(db, 'users', uid, 'lineInbox')).then(inboxEntries);
}

export function subscribeLineInbox(
  db: Firestore, uid: string, onServerEntries: (entries: InboxEntry[]) => void, onError: (error: Error) => void,
) {
  return onSnapshot(collection(db, 'users', uid, 'lineInbox'), { includeMetadataChanges: true }, (snapshot) => {
    if (!snapshot.metadata.fromCache) onServerEntries(inboxEntries(snapshot));
  }, onError);
}

export function subscribeLineConfig(
  db: Firestore, uid: string,
  onConfig: (config: LineConfig<Timestamp> | null, fromCache: boolean) => void, onError: (error: Error) => void,
) {
  return onSnapshot(doc(db, linePaths.config(uid)), { includeMetadataChanges: true }, (snapshot) => {
    const data = snapshot.data();
    if (!data) {
      onConfig(null, snapshot.metadata.fromCache);
      return;
    }
    if ((data.status !== 'linked' && data.status !== 'unlinked') || typeof data.keyId !== 'string' ||
        typeof data.publicKeySpki !== 'string' || typeof data.privateKeyIv !== 'string' ||
        typeof data.privateKeyCiphertext !== 'string') {
      onError(new Error('Invalid LINE configuration.'));
      return;
    }
    onConfig(data as LineConfig<Timestamp>, snapshot.metadata.fromCache);
  }, onError);
}

export function subscribeLineCancellations(
  db: Firestore, uid: string, onCancelled: (ids: string[], fromCache: boolean) => void, onError: () => void,
) {
  const receipts = query(collection(db, 'users', uid, 'lineReceipts'), where('state', '==', 'cancelled'));
  return onSnapshot(receipts, { includeMetadataChanges: true }, (snapshot) => {
    onCancelled(snapshot.docs.map(({ id }) => lineNoteId(id)), snapshot.metadata.fromCache);
  }, onError);
}

export function createLineEntryImporter(
  db: Firestore, uid: string, dek: CryptoKey,
  config: Pick<LineConfig<Timestamp>, 'keyId' | 'privateKeyIv' | 'privateKeyCiphertext'>,
) {
  let privateKey: Promise<CryptoKey> | undefined;
  return async (entry: InboxEntry, sortOrder: number, isActive: () => boolean): Promise<ImportResult> => {
    if (!isActive()) return 'stopped';
    const message = entry.message;
    if (!message || !/^[0-9a-f]{64}$/.test(entry.id) || message.keyId !== config.keyId) return 'conflict';
    let note: Awaited<ReturnType<typeof createLineNoteDoc>>;
    try {
      const key = await (privateKey ??= openLinePrivateKey(config, dek));
      if (!isActive()) return 'stopped';
      const text = await decryptLineInbox(message, { uid, id: entry.id, keyId: config.keyId }, key);
      const converted = convertLineMessage(text);
      if (!converted) return 'conflict';
      if (!isActive()) return 'stopped';
      note = await createLineNoteDoc(converted, sortOrder, dek);
    } catch {
      return 'conflict';
    }
    if (!isActive()) return 'stopped';

    const inboxRef = doc(db, linePaths.inbox(uid, entry.id));
    const receiptRef = doc(db, linePaths.receipt(uid, entry.id));
    const noteRef = doc(db, 'users', uid, 'notes', lineNoteId(entry.id));
    try {
      return await runTransaction(db, async (transaction) => {
        if (!isActive()) return 'stopped';
        const [inbox, receipt, existing] = await Promise.all([
          transaction.get(inboxRef), transaction.get(receiptRef), transaction.get(noteRef),
        ]);
        if (!isActive()) return 'stopped';
        if (!inbox.exists()) return 'gone';
        if (receipt.exists() || existing.exists()) return 'conflict';
        const current = readMessage(inbox.data());
        if (!current || current.version !== message.version || current.keyId !== message.keyId ||
            current.wrappedKey !== message.wrappedKey || current.iv !== message.iv ||
            current.ciphertext !== message.ciphertext || !current.receivedAt.isEqual(message.receivedAt)) {
          return 'conflict';
        }
        transaction.set(noteRef, note);
        transaction.set(receiptRef, { state: 'imported', completedAt: serverTimestamp() });
        transaction.delete(inboxRef);
        return 'imported';
      });
    } catch (error) {
      if (!isActive()) return 'stopped';
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'permission-denied') {
        // A competing import or unsend can remove the Inbox before Firestore evaluates the write rules.
        if (!(await getDocFromServer(inboxRef)).exists()) return 'gone';
      }
      throw error;
    }
  };
}
