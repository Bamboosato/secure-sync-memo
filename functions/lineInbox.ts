import { FieldValue, type DocumentSnapshot, type Firestore, type Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { encryptLineInbox } from './lineCrypto.ts';
import { lineNoteId, linePaths, type LineBinding, type LineConfig, type LineMessageRoute,
  type LineQuota, type LineReceipt, type LineUidBinding } from './lineData.ts';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MAX_DISCARD_IDS = 100;
const MESSAGE_HASH = /^[0-9a-f]{64}$/;

type ReceiveResult = 'received' | 'duplicate' | 'quota-rejected' | 'ignored';
type LinkedAccount = LineBinding<Timestamp> & { publicKeySpki: string };

function data<T>(snapshot: DocumentSnapshot): T | undefined {
  return snapshot.data() as T | undefined;
}

export function isLineEventTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 253_402_300_799_999;
}

export class LineInboxService {
  constructor(
    private readonly db: Firestore,
    private readonly isAllowed: (uid: string) => boolean,
    private readonly dailyLimit: number,
    private readonly clock = Date.now,
  ) {}

  private linkedAccount(lineKey: string, eventTime: number, forward: LineBinding<Timestamp> | undefined,
    reverse: LineUidBinding<Timestamp> | undefined, config: LineConfig<Timestamp> | undefined): LinkedAccount | undefined {
    if (forward?.status !== 'linked' || !this.isAllowed(forward.uid) || !forward.linkedAt ||
        eventTime <= forward.linkedAt.toMillis() || reverse?.status !== 'linked' ||
        reverse.lineKey !== lineKey || reverse.bindingId !== forward.bindingId ||
        reverse.keyId !== forward.keyId || !reverse.linkedAt?.isEqual(forward.linkedAt) ||
        config?.status !== 'linked' || config.keyId !== forward.keyId || !config.publicKeySpki) {
      return undefined;
    }
    return { ...forward, publicKeySpki: config.publicKeySpki };
  }

  async receive(lineKey: string, id: string, eventTime: number, text: string): Promise<ReceiveResult> {
    if (!text.trim() || !isLineEventTimestamp(eventTime)) return 'ignored';
    const forwardRef = this.db.doc(linePaths.binding(lineKey));
    const forward = data<LineBinding<Timestamp>>(await forwardRef.get());
    if (forward?.status !== 'linked' || !this.isAllowed(forward.uid)) return 'ignored';
    const { uid } = forward;
    const reverseRef = this.db.doc(linePaths.uidBinding(uid));
    const configRef = this.db.doc(linePaths.config(uid));
    const [reverseSnap, configSnap] = await this.db.getAll(reverseRef, configRef);
    const initial = this.linkedAccount(lineKey, eventTime, forward,
      data<LineUidBinding<Timestamp>>(reverseSnap!), data<LineConfig<Timestamp>>(configSnap!));
    if (!initial) return 'ignored';

    const encrypted = encryptLineInbox(text, initial.publicKeySpki, { uid, id, keyId: initial.keyId });
    const processingDay = new Date(this.clock() + JST_OFFSET_MS).toISOString().slice(0, 10);
    const quotaRef = this.db.doc(linePaths.quota(uid, processingDay));
    const routeRef = this.db.doc(linePaths.route(id));
    const receiptRef = this.db.doc(linePaths.receipt(uid, id));
    const inboxRef = this.db.doc(linePaths.inbox(uid, id));
    return this.db.runTransaction(async (tx) => {
      const [currentForward, currentReverse, currentConfig, routeSnap, receiptSnap, inboxSnap, quotaSnap] =
        await tx.getAll(forwardRef, reverseRef, configRef, routeRef, receiptRef, inboxRef, quotaRef);
      const current = this.linkedAccount(lineKey, eventTime, data<LineBinding<Timestamp>>(currentForward!),
        data<LineUidBinding<Timestamp>>(currentReverse!), data<LineConfig<Timestamp>>(currentConfig!));
      if (!current || current.uid !== uid || current.bindingId !== initial.bindingId || current.keyId !== initial.keyId ||
          current.publicKeySpki !== initial.publicKeySpki || !current.linkedAt.isEqual(initial.linkedAt)) return 'ignored';

      const route = data<LineMessageRoute>(routeSnap!);
      if (route) {
        if (route.lineKey !== lineKey || route.uid !== uid || route.bindingId !== current.bindingId) return 'ignored';
        if (route.state === 'received') return 'duplicate';
        return route.state === 'quota-rejected' ? 'quota-rejected' : 'ignored';
      }
      if (receiptSnap!.exists || inboxSnap!.exists) return 'ignored';
      const count = data<LineQuota>(quotaSnap!)?.count ?? 0;
      const routing = { uid, lineKey, bindingId: current.bindingId };
      if (count >= this.dailyLimit) {
        tx.create(routeRef, { ...routing, state: 'quota-rejected' });
        return 'quota-rejected';
      }
      tx.create(inboxRef, { ...encrypted, receivedAt: FieldValue.serverTimestamp() });
      tx.create(routeRef, { ...routing, state: 'received' });
      tx.set(quotaRef, { count: count + 1 });
      return 'received';
    });
  }

  async cancel(lineKey: string, id: string): Promise<void> {
    const routeRef = this.db.doc(linePaths.route(id));
    await this.db.runTransaction(async (tx) => {
      const route = data<LineMessageRoute>(await tx.get(routeRef));
      if (!route) {
        tx.create(routeRef, { lineKey, state: 'cancelled' });
        return;
      }
      if (route.lineKey !== lineKey || route.state === 'cancelled') return;

      const { uid } = route;
      const receiptRef = this.db.doc(linePaths.receipt(uid, id));
      const receipt = data<LineReceipt<Timestamp>>(await tx.get(receiptRef));
      tx.delete(this.db.doc(linePaths.inbox(uid, id)));
      tx.delete(this.db.doc(`users/${uid}/notes/${lineNoteId(id)}`));
      if (receipt?.state !== 'cancelled') {
        const completed = receipt?.state === 'imported' ? { completedAt: receipt.completedAt } : {};
        tx.set(receiptRef, { ...completed, state: 'cancelled', cancelledAt: FieldValue.serverTimestamp() });
      }
      tx.update(routeRef, { state: 'cancelled' });
    });
  }

  async discard(uid: string, input: unknown): Promise<{ discarded: number }> {
    const { ids, confirmed } = (input ?? {}) as Record<string, unknown>;
    if (confirmed !== true || !Array.isArray(ids) || ids.length === 0 || ids.length > MAX_DISCARD_IDS ||
        ids.some((id: unknown) => typeof id !== 'string' || !MESSAGE_HASH.test(id))) {
      throw new HttpsError('invalid-argument', '破棄対象と確認が必要です。');
    }
    const entries = [...new Set<string>(ids)].map((id) => ({
      inbox: this.db.doc(linePaths.inbox(uid, id)),
      receipt: this.db.doc(linePaths.receipt(uid, id)),
      route: this.db.doc(linePaths.route(id)),
    }));
    return this.db.runTransaction(async (tx) => {
      if (!(await tx.get(this.db.doc(linePaths.config(uid)))).exists) return { discarded: 0 };
      const snapshots = await tx.getAll(...entries.flatMap(({ inbox, receipt, route }) => [inbox, receipt, route]));
      let discarded = 0;
      for (const [index, entry] of entries.entries()) {
        const offset = index * 3;
        if (!snapshots[offset]!.exists) continue;
        const route = data<LineMessageRoute>(snapshots[offset + 2]!);
        if (route?.state !== 'received' || route.uid !== uid || snapshots[offset + 1]!.exists) {
          throw new HttpsError('failed-precondition', '破棄対象の状態を確認できません。');
        }
        tx.delete(entry.inbox);
        tx.update(entry.route, { state: 'discarded' });
        discarded += 1;
      }
      return { discarded };
    });
  }
}
