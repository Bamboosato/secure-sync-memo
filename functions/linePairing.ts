import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { FieldValue, Timestamp, type DocumentSnapshot, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { readLinePublicKey } from './lineCrypto.ts';
import { linePaths, type LineBinding, type LineConfig, type LineLinkThrottle, type LineLinkToken,
  type LinePairing, type LinePairingControl, type LineUidBinding } from './lineData.ts';
import { LINE_IV_BYTES, LINE_TAG_BITS, type LineKeyMaterial } from './lineProtocol.ts';

const LINK_LIFETIME_MS = 10 * 60 * 1000;
const CONSENT_VERSION = 1;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function data<T>(snapshot: DocumentSnapshot): T | undefined {
  return snapshot.data() as T | undefined;
}

function hash(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function isLinkToken(value: unknown): value is string {
  return typeof value === 'string' && /^[!-~]{1,512}$/.test(value);
}

function startAgain(): HttpsError {
  return new HttpsError('failed-precondition', 'LINEで連携開始からやり直してください。');
}

function isCanonicalBase64(value: unknown, min: number, max = min): value is string {
  if (typeof value !== 'string' || value.length > 4 * Math.ceil(max / 3)) return false;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length >= min && bytes.length <= max && bytes.toString('base64') === value;
}

function readCandidate(value: unknown, keyId: string): LineKeyMaterial {
  if (value && typeof value === 'object') {
    const { publicKeySpki, privateKeyIv, privateKeyCiphertext } = value as Record<string, unknown>;
    if (isCanonicalBase64(publicKeySpki, 256, 512) &&
        isCanonicalBase64(privateKeyIv, LINE_IV_BYTES) &&
        isCanonicalBase64(privateKeyCiphertext, LINE_TAG_BITS / 8 + 1, 4096)) {
      try {
        readLinePublicKey(publicKeySpki);
        return { keyId, publicKeySpki, privateKeyIv, privateKeyCiphertext };
      } catch {
        // The underlying crypto error can include input-derived data.
      }
    }
  }
  throw new HttpsError('invalid-argument', 'LINEの連携鍵が無効です。');
}

export class LinePairingService {
  constructor(
    private readonly db: Firestore,
    private readonly isAllowed: (uid: string) => boolean,
    private readonly clock = Date.now,
  ) {}

  async reserveLinkAttempt(lineKey: string, limit: number): Promise<boolean> {
    const ref = this.db.doc(linePaths.throttle(lineKey));
    return this.db.runTransaction(async (tx) => {
      const current = data<LineLinkThrottle<Timestamp>>(await tx.get(ref));
      const now = this.clock();
      if (current && current.expiresAt.toMillis() > now) {
        if (current.count >= limit) return false;
        tx.update(ref, { count: current.count + 1 });
      } else {
        tx.set(ref, {
          windowStart: Timestamp.fromMillis(now),
          expiresAt: Timestamp.fromMillis(now + LINK_LIFETIME_MS),
          count: 1,
        });
      }
      return true;
    });
  }

  async rememberLinkToken(linkToken: string, lineKey: string, issuedAt: number): Promise<void> {
    await this.db.doc(linePaths.linkToken(hash(linkToken))).create({
      lineKey,
      issuedAt: Timestamp.fromMillis(issuedAt),
      expiresAt: Timestamp.fromMillis(issuedAt + LINK_LIFETIME_MS),
    });
  }

  async begin(uid: string, linkToken: unknown): Promise<{ existingKeyId: string | null }> {
    this.requireInvitation(uid);
    if (!isLinkToken(linkToken)) throw new HttpsError('invalid-argument', '連携情報が無効です。');
    const tokenRef = this.db.doc(linePaths.linkToken(hash(linkToken)));
    const controlRef = this.db.doc(linePaths.pairingControl(uid));
    const configRef = this.db.doc(linePaths.config(uid));
    const userRef = this.db.doc(`users/${uid}`);

    // A Firestore retry must not adopt a newer UID or LINE-side generation.
    const [initialTokenSnap, initialControlSnap] = await this.db.getAll(tokenRef, controlRef);
    const initialToken = data<LineLinkToken<Timestamp>>(initialTokenSnap!);
    if (!initialToken) throw startAgain();
    const pairingGeneration = data<LinePairingControl<Timestamp>>(initialControlSnap!)?.pairingGeneration ?? 0;
    const forwardRef = this.db.doc(linePaths.binding(initialToken.lineKey));
    const initialForward = data<LineBinding<Timestamp>>(await forwardRef.get());
    if (initialForward?.status === 'linked') throw startAgain();
    const lineBindingId = initialForward?.bindingId ?? null;
    return this.db.runTransaction(async (tx) => {
      const [tokenSnap, controlSnap, configSnap, userSnap, forwardSnap] =
        await tx.getAll(tokenRef, controlRef, configRef, userRef, forwardRef);
      const token = data<LineLinkToken<Timestamp>>(tokenSnap!);
      const control = data<LinePairingControl<Timestamp>>(controlSnap!);
      const config = data<LineConfig<Timestamp>>(configSnap!);
      const forward = data<LineBinding<Timestamp>>(forwardSnap!);
      if (!userSnap!.exists || !token || token.lineKey !== initialToken.lineKey ||
          token.expiresAt.toMillis() <= this.clock() ||
          (control?.pairingGeneration ?? 0) !== pairingGeneration ||
          (control?.invalidatedAt && token.issuedAt.toMillis() <= control.invalidatedAt.toMillis()) ||
          config?.status === 'linked' || forward?.status === 'linked' ||
          (forward?.bindingId ?? null) !== lineBindingId ||
          (token.preparation && (token.preparation.uid !== uid ||
            token.preparation.pairingGeneration !== pairingGeneration ||
            token.preparation.lineBindingId !== lineBindingId || token.preparation.submitted))) {
        throw startAgain();
      }
      if (!control) tx.create(controlRef, { pairingGeneration });
      if (!token.preparation) {
        tx.update(tokenRef, { preparation: { uid, pairingGeneration, lineBindingId, submitted: false } });
      }
      return { existingKeyId: config?.keyId ?? null };
    });
  }

  async prepare(uid: string, input: unknown): Promise<{ accountLinkUrl: string }> {
    this.requireInvitation(uid);
    const { linkToken, keyId, consentVersion, candidateKey } = (input ?? {}) as Record<string, unknown>;
    if (!isLinkToken(linkToken) || consentVersion !== CONSENT_VERSION ||
        typeof keyId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(keyId)) {
      throw new HttpsError('invalid-argument', '連携情報または同意が無効です。');
    }
    const candidate = candidateKey === undefined ? undefined : readCandidate(candidateKey, keyId);
    const nonce = randomBytes(32).toString('base64url');
    const pendingRef = this.db.doc(linePaths.pairing(hash(nonce)));
    const tokenRef = this.db.doc(linePaths.linkToken(hash(linkToken)));
    const controlRef = this.db.doc(linePaths.pairingControl(uid));
    const configRef = this.db.doc(linePaths.config(uid));
    const reverseRef = this.db.doc(linePaths.uidBinding(uid));
    await this.db.runTransaction(async (tx) => {
      const [tokenSnap, controlSnap, configSnap, reverseSnap] = await tx.getAll(tokenRef, controlRef, configRef, reverseRef);
      const token = data<LineLinkToken<Timestamp>>(tokenSnap!);
      const control = data<LinePairingControl<Timestamp>>(controlSnap!);
      const config = data<LineConfig<Timestamp>>(configSnap!);
      const reverse = data<LineUidBinding<Timestamp>>(reverseSnap!);
      const generation = token?.preparation;
      const now = this.clock();
      if (!token || !generation || generation.uid !== uid || generation.submitted ||
          generation.pairingGeneration !== (control?.pairingGeneration ?? 0) ||
          token.expiresAt.toMillis() <= now || config?.status === 'linked' || reverse?.status === 'linked') {
        throw startAgain();
      }
      const forward = data<LineBinding<Timestamp>>(await tx.get(this.db.doc(linePaths.binding(token.lineKey))));
      if (forward?.status === 'linked' || (forward?.bindingId ?? null) !== generation.lineBindingId ||
          (config ? candidate !== undefined || config.keyId !== keyId : candidate === undefined)) {
        throw startAgain();
      }
      const material = (config ?? candidate)!;
      const pending: LinePairing<Timestamp> = {
        uid, lineKey: token.lineKey, keyId, pairingGeneration: generation.pairingGeneration,
        lineBindingId: generation.lineBindingId,
        candidatePublicKeySpki: material.publicKeySpki,
        candidatePrivateKeyIv: material.privateKeyIv,
        candidatePrivateKeyCiphertext: material.privateKeyCiphertext,
        expiresAt: Timestamp.fromMillis(Math.min(now + LINK_LIFETIME_MS, token.expiresAt.toMillis())),
      };
      tx.create(pendingRef, pending);
      tx.update(tokenRef, { 'preparation.submitted': true });
    });
    const url = new URL('https://access.line.me/dialog/bot/accountLink');
    url.search = new URLSearchParams({ linkToken, nonce }).toString();
    return { accountLinkUrl: url.toString() };
  }

  async complete(lineKey: string, result: unknown, nonce: unknown): Promise<boolean> {
    if ((result !== 'ok' && result !== 'failed') || typeof nonce !== 'string' || !NONCE_PATTERN.test(nonce)) return false;
    const pendingRef = this.db.doc(linePaths.pairing(hash(nonce)));
    const bindingId = randomUUID();
    return this.db.runTransaction(async (tx) => {
      const pending = data<LinePairing<Timestamp>>(await tx.get(pendingRef));
      if (!pending || pending.lineKey !== lineKey) return false;
      if (result === 'failed' || pending.expiresAt.toMillis() <= this.clock() || !this.isAllowed(pending.uid)) {
        tx.delete(pendingRef);
        return false;
      }
      const { uid, keyId } = pending;
      const forwardRef = this.db.doc(linePaths.binding(lineKey));
      const reverseRef = this.db.doc(linePaths.uidBinding(uid));
      const configRef = this.db.doc(linePaths.config(uid));
      const controlRef = this.db.doc(linePaths.pairingControl(uid));
      const [forwardSnap, reverseSnap, configSnap, controlSnap, userSnap] =
        await tx.getAll(forwardRef, reverseRef, configRef, controlRef, this.db.doc(`users/${uid}`));
      const forward = data<LineBinding<Timestamp>>(forwardSnap!);
      const reverse = data<LineUidBinding<Timestamp>>(reverseSnap!);
      const config = data<LineConfig<Timestamp>>(configSnap!);
      const control = data<LinePairingControl<Timestamp>>(controlSnap!);
      if (!userSnap!.exists || (control?.pairingGeneration ?? 0) !== pending.pairingGeneration ||
          pending.expiresAt.toMillis() <= this.clock() ||
          (forward?.bindingId ?? null) !== pending.lineBindingId ||
          forward?.status === 'linked' || reverse?.status === 'linked' || config?.status === 'linked' ||
          (config && config.keyId !== keyId)) {
        // A redelivered callback must not link later if an existing binding is removed.
        tx.delete(pendingRef);
        return false;
      }

      const linkedAt = FieldValue.serverTimestamp();
      const binding = { keyId, bindingId, status: 'linked', linkedAt };
      tx.set(forwardRef, { ...binding, uid });
      tx.set(reverseRef, { ...binding, lineKey });
      if (config) {
        tx.update(configRef, { status: 'linked', updatedAt: linkedAt });
      } else {
        tx.create(configRef, {
          status: 'linked', keyId, updatedAt: linkedAt,
          publicKeySpki: pending.candidatePublicKeySpki,
          privateKeyIv: pending.candidatePrivateKeyIv,
          privateKeyCiphertext: pending.candidatePrivateKeyCiphertext,
        });
      }
      tx.delete(pendingRef);
      return true;
    });
  }

  async unlink(uid: string): Promise<void> {
    const reverseRef = this.db.doc(linePaths.uidBinding(uid));
    const configRef = this.db.doc(linePaths.config(uid));
    const controlRef = this.db.doc(linePaths.pairingControl(uid));
    await this.db.runTransaction(async (tx) => {
      const [reverseSnap, configSnap, controlSnap] = await tx.getAll(reverseRef, configRef, controlRef);
      const reverse = data<LineUidBinding<Timestamp>>(reverseSnap!);
      const control = data<LinePairingControl<Timestamp>>(controlSnap!);
      if (!control && !configSnap!.exists && !reverse && !this.isAllowed(uid)) return;
      if (reverse?.status === 'linked') {
        const forwardRef = this.db.doc(linePaths.binding(reverse.lineKey));
        const forward = data<LineBinding<Timestamp>>(await tx.get(forwardRef));
        if (forward?.uid === uid && forward.bindingId === reverse.bindingId && forward.status === 'linked') {
          tx.update(forwardRef, { status: 'unlinked' });
        }
        tx.update(reverseRef, { status: 'unlinked' });
      }
      const now = FieldValue.serverTimestamp();
      if (configSnap!.exists) tx.update(configRef, { status: 'unlinked', updatedAt: now });
      tx.set(controlRef, { pairingGeneration: (control?.pairingGeneration ?? 0) + 1, invalidatedAt: now });
    });
  }

  private requireInvitation(uid: string): void {
    if (!this.isAllowed(uid)) throw new HttpsError('permission-denied', 'LINE連携は招待制です。');
  }
}
