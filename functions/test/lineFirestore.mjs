import assert from 'node:assert/strict';
import {
  constants, createDecipheriv, createHash, generateKeyPairSync, privateDecrypt, randomBytes,
} from 'node:crypto';
import { after, beforeEach, test } from 'node:test';
import { deleteApp, getApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { LineInboxService } from '../lib/lineInbox.js';
import { LinePairingService } from '../lib/linePairing.js';
import { lineNoteId, linePaths } from '../lib/lineData.js';
import { lineBindingKey, lineMessageId } from '../lib/lineIdentity.js';
import { lineInboxAad } from '../lib/lineProtocol.js';

const host = process.env.FIRESTORE_EMULATOR_HOST;
assert.match(host ?? '', /^(127\.0\.0\.1|localhost):[1-9][0-9]{0,4}$/, 'Run only against a local Firestore Emulator.');
const projectId = 'demo-secure-sync-memo';
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId });
process.env.LINE_INTEGRATION_ENABLED = 'true';
process.env.LINE_RECEIVING_ENABLED = 'true';
const { lineBeginPairing, linePreparePairing } = await import('../lib/index.js');
const app = getApp();
const db = getFirestore(app);
const uidA = 'synthetic-owner-a';
const uidB = 'synthetic-owner-b';
const lineA = lineBindingKey('10000', 'U' + 'a'.repeat(32));
const lineB = lineBindingKey('10000', 'U' + 'b'.repeat(32));
const hash = (value) => createHash('sha256').update(value).digest('hex');
const id = (value) => lineMessageId('10000', value);
let now;
const pairing = new LinePairingService(db, () => now);
const inbox = new LineInboxService(db, 2, () => now);

function keyFixture(keyId) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    keyId, privateKey,
    candidateKey: {
      publicKeySpki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      privateKeyIv: randomBytes(12).toString('base64'),
      privateKeyCiphertext: randomBytes(32).toString('base64'),
    },
  };
}

const keyA = keyFixture('synthetic-key-a');
const keyB = keyFixture('synthetic-key-b');

function openEnvelope(envelope, context, privateKey) {
  const key = privateDecrypt({
    key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256',
  }, Buffer.from(envelope.wrappedKey, 'base64'));
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
  cipher.setAuthTag(ciphertext.subarray(-16));
  cipher.setAAD(lineInboxAad(context));
  return Buffer.concat([cipher.update(ciphertext.subarray(0, -16)), cipher.final()]).toString('utf8');
}

beforeEach(async () => {
  const reset = await fetch(`http://${host}/emulator/v1/projects/${projectId}/databases/(default)/documents`, { method: 'DELETE' });
  assert.equal(reset.ok, true);
  now = Date.now();
  await Promise.all([uidA, uidB].map((uid) => db.doc(`users/${uid}`).set({ synthetic: true })));
});
after(() => deleteApp(app));

const read = async (path) => (await db.doc(path).get()).data();
const notePath = (uid, messageId) => `users/${uid}/notes/${lineNoteId(messageId)}`;
const eventAfter = async (lineKey) => Math.floor((await read(linePaths.binding(lineKey))).linkedAt.toMillis()) + 1;

async function submit(uid, lineKey, fixture, token, service = pairing) {
  await pairing.rememberLinkToken(token, lineKey, now);
  const { existingKeyId } = await service.begin(uid, token);
  const { accountLinkUrl } = await service.prepare(uid, {
    linkToken: token, consentVersion: 1, keyId: existingKeyId ?? fixture.keyId,
    ...(existingKeyId ? {} : { candidateKey: fixture.candidateKey }),
  });
  const url = new URL(accountLinkUrl);
  assert.equal(url.origin + url.pathname, 'https://access.line.me/dialog/bot/accountLink');
  assert.equal(url.searchParams.get('linkToken'), token);
  return url.searchParams.get('nonce');
}

async function link(uid, lineKey, fixture, token) {
  const nonce = await submit(uid, lineKey, fixture, token);
  assert.equal(await pairing.complete(lineKey, 'ok', nonce), true);
  return eventAfter(lineKey);
}

function pauseFirstTransaction() {
  let announce;
  let resume;
  const waiting = new Promise((resolve) => { announce = resolve; });
  const paused = new Promise((resolve) => { resume = resolve; });
  let first = true;
  const delayedDb = new Proxy(db, {
    get(target, name) {
      if (name === 'runTransaction') {
        return async (...args) => {
          if (first) {
            first = false;
            announce();
            await paused;
          }
          return target.runTransaction(...args);
        };
      }
      const value = Reflect.get(target, name);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { delayedDb, waiting, resume };
}

test('T04/T18 Google users can link without advance registration, while other providers are rejected', async () => {
  const newUid = 'synthetic-new-google-user';
  await db.doc(`users/${newUid}`).set({ synthetic: true });
  const linkToken = 'synthetic-self-service-token';
  await pairing.rememberLinkToken(linkToken, lineA, now);
  const request = (provider, data) => ({
    auth: { uid: newUid, token: { firebase: { sign_in_provider: provider } } }, rawRequest: {}, data,
  });
  const preparation = { linkToken, keyId: keyA.keyId, consentVersion: 1, candidateKey: keyA.candidateKey };
  await assert.rejects(lineBeginPairing.run({ data: { linkToken }, rawRequest: {} }), { code: 'unauthenticated' });
  await assert.rejects(lineBeginPairing.run(request('password', { linkToken })), { code: 'permission-denied' });
  assert.equal(await read(linePaths.pairingControl(newUid)), undefined);

  assert.deepEqual(await lineBeginPairing.run(request('google.com', { linkToken })), { existingKeyId: null });
  await assert.rejects(linePreparePairing.run(request('password', preparation)), { code: 'permission-denied' });
  const { accountLinkUrl } = await linePreparePairing.run(request('google.com', preparation));
  assert.equal(await read(linePaths.config(newUid)), undefined);
  assert.equal(await read(linePaths.uidBinding(newUid)), undefined);
  assert.equal(await inbox.receive(lineA, id('before-link'), now, 'Synthetic'), 'ignored');

  const nonce = new URL(accountLinkUrl).searchParams.get('nonce');
  assert.equal(await pairing.complete(lineA, 'ok', nonce), true);
  const binding = await read(linePaths.binding(lineA));
  const uidBinding = await read(linePaths.uidBinding(newUid));
  assert.equal(binding.uid, newUid);
  assert.equal(uidBinding.lineKey, lineA);
  assert.equal(uidBinding.bindingId, binding.bindingId);
  assert.equal((await read(linePaths.config(newUid))).status, 'linked');
  const messageId = id('after-link');
  assert.equal(await inbox.receive(lineA, messageId, await eventAfter(lineA), 'Synthetic'), 'received');
  assert.ok(await read(linePaths.inbox(newUid, messageId)));
  assert.equal(await read(linePaths.inbox(uidA, messageId)), undefined);
});

test('T04/T20 token and nonce bind one UID and LINE sender, are one-time and are persisted only as hashes', async () => {
  const token = 'synthetic-pairing-token';
  await pairing.rememberLinkToken(token, lineA, now);
  await assert.rejects(pairing.begin('synthetic-without-key-setup', token), { code: 'failed-precondition' });
  await assert.rejects(pairing.begin(uidA, 'unknown-token'), { code: 'failed-precondition' });
  assert.deepEqual(await pairing.begin(uidA, token), { existingKeyId: null });
  await assert.rejects(pairing.begin(uidB, token), { code: 'failed-precondition' });
  await assert.rejects(pairing.prepare(uidA, { linkToken: token, keyId: keyA.keyId }), { code: 'invalid-argument' });
  await assert.rejects(pairing.prepare(uidA, {
    linkToken: token, consentVersion: 1, keyId: keyA.keyId, candidateKey: { publicKeySpki: 'invalid' },
  }), { code: 'invalid-argument' });
  const result = await pairing.prepare(uidA, {
    linkToken: token, consentVersion: 1, keyId: keyA.keyId, candidateKey: keyA.candidateKey,
  });
  const nonce = new URL(result.accountLinkUrl).searchParams.get('nonce');
  assert.match(nonce, /^[A-Za-z0-9_-]{43}$/);
  const storedToken = await read(linePaths.linkToken(hash(token)));
  assert.equal(storedToken.lineKey, lineA);
  assert.equal(JSON.stringify(storedToken).includes(token), false);
  const pending = await read(linePaths.pairing(hash(nonce)));
  assert.equal(JSON.stringify(pending).includes(nonce), false);
  assert.equal(await read(linePaths.config(uidA)), undefined);
  assert.equal(await pairing.complete(lineB, 'ok', nonce), false);
  assert.equal(await pairing.complete(lineA, 'ok', nonce), true);
  assert.equal(await pairing.complete(lineA, 'ok', nonce), false);
  assert.equal(await read(linePaths.pairing(hash(nonce))), undefined);
  await assert.rejects(pairing.begin(uidA, token), { code: 'failed-precondition' });
});

test('T04/T22 a failed callback or removed app profile retires the associated preparation', async () => {
  const failed = await submit(uidA, lineA, keyA, 'failed-callback');
  assert.equal(await pairing.complete(lineA, 'failed', failed), false);
  assert.equal(await pairing.complete(lineA, 'ok', failed), false);
  const pending = await submit(uidA, lineA, keyA, 'removed-profile');
  await db.doc(`users/${uidA}`).delete();
  assert.equal(await pairing.complete(lineA, 'ok', pending), false);
  await db.doc(`users/${uidA}`).set({ synthetic: true });
  assert.equal(await pairing.complete(lineA, 'ok', pending), false);
  assert.equal(await read(linePaths.config(uidA)), undefined);
});

test('T04/T22 rejects expired tokens and caps nonce expiry at the original token expiry', async () => {
  const token = 'synthetic-expiry';
  const start = now;
  await pairing.rememberLinkToken(token, lineA, start);
  now = start + 9 * 60_000;
  await pairing.begin(uidA, token);
  const result = await pairing.prepare(uidA, {
    linkToken: token, keyId: keyA.keyId, consentVersion: 1, candidateKey: keyA.candidateKey,
  });
  const nonce = new URL(result.accountLinkUrl).searchParams.get('nonce');
  assert.equal((await read(linePaths.pairing(hash(nonce)))).expiresAt.toMillis(), start + 10 * 60_000);
  await pairing.rememberLinkToken('unclaimed-expiry', lineB, start);
  now = start + 10 * 60_000;
  assert.equal(await pairing.complete(lineA, 'ok', nonce), false);
  await assert.rejects(pairing.begin(uidB, 'unclaimed-expiry'), { code: 'failed-precondition' });
});

test('T17/T22 concurrent confirmations enforce one LINE ID per UID and keep the winning keys', async () => {
  const sameLineA = await submit(uidA, lineA, keyA, 'same-line-a');
  const sameLineB = await submit(uidB, lineA, keyB, 'same-line-b');
  const outcomes = await Promise.all([pairing.complete(lineA, 'ok', sameLineA), pairing.complete(lineA, 'ok', sameLineB)]);
  assert.equal(outcomes.filter(Boolean).length, 1);
  const winner = outcomes[0] ? uidA : uidB;
  const loser = winner === uidA ? uidB : uidA;
  const winningKey = winner === uidA ? keyA : keyB;
  const losingKey = winner === uidA ? keyB : keyA;
  assert.equal((await read(linePaths.binding(lineA))).uid, winner);
  assert.equal((await read(linePaths.config(winner))).publicKeySpki, winningKey.candidateKey.publicKeySpki);
  assert.equal(await read(linePaths.config(loser)), undefined);
  const losingNonce = outcomes[0] ? sameLineB : sameLineA;
  await pairing.unlink(winner);
  assert.equal(await pairing.complete(lineA, 'ok', losingNonce), false);
  assert.equal(await read(linePaths.config(loser)), undefined);

  now = Date.now() + 1000;
  const second = await submit(loser, lineB, losingKey, 'same-uid-b');
  // Prepare a second candidate with a third sender while the same UID is still unlinked.
  const lineC = lineBindingKey('10000', 'U' + 'c'.repeat(32));
  const third = await submit(loser, lineC, winningKey, 'same-uid-c');
  const reverseOutcomes = await Promise.all([pairing.complete(lineB, 'ok', second), pairing.complete(lineC, 'ok', third)]);
  assert.equal(reverseOutcomes.filter(Boolean).length, 1);
  const reverse = await read(linePaths.uidBinding(loser));
  assert.equal(reverse.lineKey, reverseOutcomes[0] ? lineB : lineC);
  assert.equal((await read(linePaths.config(loser))).keyId, reverse.keyId);
});

test('T22 unlink invalidates an in-flight begin, older unclaimed tokens, and delayed confirmations', async () => {
  const token = 'initial-token';
  await pairing.rememberLinkToken(token, lineA, now);
  const fence = pauseFirstTransaction();
  const delayedPairing = new LinePairingService(fence.delayedDb, () => now);
  const begun = assert.rejects(delayedPairing.begin(uidA, token), { code: 'failed-precondition' });
  await fence.waiting;
  try {
    await pairing.unlink(uidA);
  } finally {
    fence.resume();
  }
  await begun;
  await assert.rejects(pairing.begin(uidA, token), { code: 'failed-precondition' });
  now = Date.now() + 1000;
  const nonce = await submit(uidA, lineA, keyA, 'later-token');
  assert.equal(await read(linePaths.config(uidA)), undefined);
  await pairing.unlink(uidA);
  assert.equal(await pairing.complete(lineA, 'ok', nonce), false);
  assert.equal(await read(linePaths.config(uidA)), undefined);
});

test('T17/T22 a LINE-side generation change retires a different UID’s pending preparation', async () => {
  const waitingToken = 'synthetic-unsubmitted-preparation';
  await pairing.rememberLinkToken(waitingToken, lineA, now);
  await pairing.begin(uidB, waitingToken);
  const delayedNonce = await submit(uidB, lineA, keyB, 'synthetic-pending-confirmation');
  await link(uidA, lineA, keyA, 'synthetic-current-connection');
  await pairing.unlink(uidA);

  assert.ok(await read(linePaths.pairing(hash(delayedNonce))));
  assert.equal(await pairing.complete(lineA, 'ok', delayedNonce), false);
  assert.equal(await read(linePaths.pairing(hash(delayedNonce))), undefined);
  assert.equal(await read(linePaths.config(uidB)), undefined);
  assert.equal(await read(linePaths.uidBinding(uidB)), undefined);
  assert.equal((await read(linePaths.binding(lineA))).status, 'unlinked');

  await assert.rejects(pairing.begin(uidB, waitingToken), { code: 'failed-precondition' });
  await assert.rejects(pairing.prepare(uidB, {
    linkToken: waitingToken, keyId: keyB.keyId, consentVersion: 1, candidateKey: keyB.candidateKey,
  }), { code: 'failed-precondition' });

  now = Date.now() + 1000;
  await link(uidB, lineA, keyB, 'synthetic-fresh-connection');
  assert.equal((await read(linePaths.binding(lineA))).uid, uidB);
  assert.equal((await read(linePaths.config(uidB))).keyId, keyB.keyId);
});

test('T16 routes two users to independently encrypted inboxes and keeps routing metadata body-free', async () => {
  const [timeA, timeB] = await Promise.all([
    link(uidA, lineA, keyA, 'synthetic-link-a'), link(uidB, lineB, keyB, 'synthetic-link-b'),
  ]);
  const msgA = id('message-a');
  const msgB = id('message-b');
  const textA = '合成データ A https://example.test/';
  const textB = '合成データ B';
  assert.deepEqual(await Promise.all([
    inbox.receive(lineA, msgA, timeA, textA), inbox.receive(lineB, msgB, timeB, textB),
  ]), ['received', 'received']);
  assert.equal(await read(linePaths.inbox(uidA, msgB)), undefined);
  assert.equal(await read(linePaths.inbox(uidB, msgA)), undefined);
  const envelopeA = await read(linePaths.inbox(uidA, msgA));
  const envelopeB = await read(linePaths.inbox(uidB, msgB));
  const contextA = { uid: uidA, id: msgA, keyId: keyA.keyId };
  assert.equal(openEnvelope(envelopeA, contextA, keyA.privateKey), textA);
  assert.equal(openEnvelope(envelopeB, { uid: uidB, id: msgB, keyId: keyB.keyId }, keyB.privateKey), textB);
  assert.throws(() => openEnvelope(envelopeA, contextA, keyB.privateKey));
  assert.deepEqual(Object.keys(envelopeA).sort(), ['ciphertext', 'iv', 'keyId', 'receivedAt', 'version', 'wrappedKey']);
  assert.deepEqual(Object.keys(await read(linePaths.route(msgA))).sort(), ['bindingId', 'lineKey', 'state', 'uid']);
});

test('T18 limits successful messages per JST day, with concurrent duplicates and bodyless quota rejection', async () => {
  const eventTime = await link(uidA, lineA, keyA, 'jst-link');
  now = Date.parse('2030-01-01T14:59:59.999Z');
  const msg = id('duplicate');
  const duplicateOutcomes = await Promise.all([
    inbox.receive(lineA, msg, eventTime, 'Synthetic'),
    inbox.receive(lineA, msg, eventTime, 'Synthetic'),
  ]);
  assert.deepEqual(duplicateOutcomes.sort(), ['duplicate', 'received']);
  assert.equal(await inbox.receive(lineA, id('second'), eventTime, 'Synthetic'), 'received');
  const rejected = id('rejected');
  assert.equal(await inbox.receive(lineA, rejected, eventTime, 'Synthetic'), 'quota-rejected');
  assert.equal((await read(linePaths.quota(uidA, '2030-01-01'))).count, 2);
  assert.equal(await read(linePaths.inbox(uidA, rejected)), undefined);
  assert.equal((await read(linePaths.route(rejected))).state, 'quota-rejected');
  now += 1;
  assert.equal(await inbox.receive(lineA, rejected, eventTime, 'Synthetic'), 'quota-rejected');
  assert.equal(await inbox.receive(lineA, msg, eventTime, 'Synthetic'), 'duplicate');
  assert.equal(await inbox.receive(lineA, id('new-day'), eventTime, 'Synthetic'), 'received');
  assert.equal((await read(linePaths.quota(uidA, '2030-01-02'))).count, 1);
});

test('T18 rate limits link issuance per sender in a ten-minute window', async () => {
  assert.deepEqual(await Promise.all([1, 2, 3, 4].map(() => pairing.reserveLinkAttempt(lineA, 3))).then((values) =>
    values.sort()), [false, true, true, true]);
  assert.equal(await pairing.reserveLinkAttempt(lineB, 3), true);
  now += 10 * 60_000 - 1;
  assert.equal(await pairing.reserveLinkAttempt(lineA, 3), false);
  now += 1;
  assert.equal(await pairing.reserveLinkAttempt(lineA, 3), true);
});

test('T14/T21 ignores unlinked or outdated deliveries and rechecks binding after encryption', async () => {
  const eventTime = await link(uidA, lineA, keyA, 'initial-binding');
  const stale = id('stale');
  assert.equal(await inbox.receive(lineA, stale, eventTime - 1, 'Synthetic'), 'ignored');
  assert.equal(await inbox.receive(lineA, stale, Number.NaN, 'Synthetic'), 'ignored');
  assert.equal(await inbox.receive(lineB, stale, eventTime, 'Synthetic'), 'ignored');
  const persisted = id('persisted');
  assert.equal(await inbox.receive(lineA, persisted, eventTime, 'Synthetic'), 'received');
  const fence = pauseFirstTransaction();
  const pending = new LineInboxService(fence.delayedDb, 100).receive(lineA, stale, eventTime, 'Synthetic');
  await fence.waiting;
  try {
    await pairing.unlink(uidA);
  } finally {
    fence.resume();
  }
  assert.equal(await pending, 'ignored');
  assert.equal(await read(linePaths.route(stale)), undefined);
  assert.ok(await read(linePaths.inbox(uidA, persisted)));
  assert.equal((await read(linePaths.config(uidA))).publicKeySpki, keyA.candidateKey.publicKeySpki);
  assert.equal((await read(linePaths.uidBinding(uidA))).status, 'unlinked');
  assert.equal((await read(linePaths.binding(lineA))).status, 'unlinked');
  const newTime = await link(uidB, lineA, keyB, 'new-owner');
  assert.equal(await inbox.receive(lineA, stale, eventTime, 'Synthetic'), 'ignored');
  assert.equal(await inbox.receive(lineA, persisted, newTime, 'Synthetic'), 'ignored');
  assert.equal(await read(linePaths.inbox(uidB, persisted)), undefined);
});

test('T14/T22 relinking a UID reuses the existing key and refuses replacement candidates', async () => {
  await link(uidA, lineA, keyA, 'first-link');
  await pairing.unlink(uidA);
  now = Date.now() + 1000;
  await pairing.rememberLinkToken('replacement', lineB, now);
  assert.deepEqual(await pairing.begin(uidA, 'replacement'), { existingKeyId: keyA.keyId });
  await assert.rejects(pairing.prepare(uidA, {
    linkToken: 'replacement', consentVersion: 1, keyId: keyB.keyId, candidateKey: keyB.candidateKey,
  }), { code: 'failed-precondition' });
  const secondTime = await link(uidA, lineB, keyB, 'replacement-retry');
  const cfg = await read(linePaths.config(uidA));
  assert.equal(cfg.publicKeySpki, keyA.candidateKey.publicKeySpki);
  assert.equal(cfg.keyId, keyA.keyId);
  assert.equal(await inbox.receive(lineB, id('second-key-check'), secondTime, 'Synthetic'), 'received');
});

test('T09/T19 unsend uses the original sender and UID after unlink, including edited trash', async () => {
  const eventTime = await link(uidA, lineA, keyA, 'cancel-link');
  const messageId = id('to-cancel');
  await inbox.receive(lineA, messageId, eventTime, 'Synthetic');
  const completedAt = FieldValue.serverTimestamp();
  await db.runTransaction(async (tx) => {
    tx.delete(db.doc(linePaths.inbox(uidA, messageId)));
    tx.create(db.doc(linePaths.receipt(uidA, messageId)), { state: 'imported', completedAt });
    tx.create(db.doc(notePath(uidA, messageId)), { title: 'Synthetic edited note', isDeleted: true });
  });
  await pairing.unlink(uidA);
  const newTime = await link(uidB, lineA, keyB, 'cancel-new-link');
  await inbox.cancel(lineB, messageId);
  assert.ok(await read(notePath(uidA, messageId)));
  await inbox.cancel(lineA, messageId);
  assert.equal(await read(notePath(uidA, messageId)), undefined);
  const receipt = await read(linePaths.receipt(uidA, messageId));
  assert.equal(receipt.state, 'cancelled');
  assert.ok(receipt.completedAt && receipt.cancelledAt);
  assert.equal(await read(linePaths.receipt(uidB, messageId)), undefined);
  assert.equal(await inbox.receive(lineA, messageId, newTime, 'Synthetic'), 'ignored');
  await inbox.cancel(lineA, messageId);
  assert.ok((await read(linePaths.receipt(uidA, messageId))).cancelledAt.isEqual(receipt.cancelledAt));
});

test('T09/T19 early and concurrent unsend never leave a note or inbox behind', async () => {
  const first = id('unsend-first');
  await inbox.cancel(lineA, first);
  const eventTime = await link(uidA, lineA, keyA, 'race-link');
  assert.equal(await inbox.receive(lineA, first, eventTime, 'Synthetic'), 'ignored');
  const second = id('unsend-concurrent');
  await Promise.all([
    inbox.receive(lineA, second, eventTime, 'Synthetic'), inbox.cancel(lineA, second),
  ]);
  assert.equal((await read(linePaths.route(second))).state, 'cancelled');
  assert.equal(await read(linePaths.inbox(uidA, second)), undefined);

  const third = id('import-concurrent');
  await inbox.receive(lineA, third, eventTime, 'Synthetic');
  const inboxRef = db.doc(linePaths.inbox(uidA, third));
  const receiptRef = db.doc(linePaths.receipt(uidA, third));
  const noteRef = db.doc(notePath(uidA, third));
  await Promise.all([
    db.runTransaction(async (tx) => {
      const [entry, receipt, note] = await tx.getAll(inboxRef, receiptRef, noteRef);
      if (!entry.exists || receipt.exists || note.exists) return;
      tx.delete(inboxRef);
      tx.create(receiptRef, { state: 'imported', completedAt: FieldValue.serverTimestamp() });
      tx.create(noteRef, { title: 'Synthetic concurrent import' });
    }),
    inbox.cancel(lineA, third),
  ]);
  assert.equal((await read(linePaths.receipt(uidA, third))).state, 'cancelled');
  assert.equal(await read(noteRef.path), undefined);
  assert.equal(await read(inboxRef.path), undefined);
});

test('T14 discards only confirmed owner entries and keeps a redelivery-suppression marker', async () => {
  const time = await link(uidA, lineA, keyA, 'discard-link');
  const messageId = id('discarded');
  await inbox.receive(lineA, messageId, time, 'Synthetic');
  await assert.rejects(inbox.discard(uidA, { ids: [messageId] }), { code: 'invalid-argument' });
  assert.deepEqual(await inbox.discard(uidB, { confirmed: true, ids: [messageId] }), { discarded: 0 });
  assert.ok(await read(linePaths.inbox(uidA, messageId)));
  await pairing.unlink(uidA);
  assert.deepEqual(await inbox.discard(uidA, { confirmed: true, ids: [messageId, messageId] }), { discarded: 1 });
  assert.equal((await read(linePaths.route(messageId))).state, 'discarded');
  assert.equal(await read(linePaths.inbox(uidA, messageId)), undefined);
  now = Date.now() + 1000;
  const newTime = await link(uidA, lineA, keyA, 'discard-relink');
  assert.equal(await inbox.receive(lineA, messageId, newTime, 'Synthetic'), 'ignored');
});
