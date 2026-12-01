import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import {
  Timestamp,
  deleteDoc,
  disableNetwork,
  doc,
  enableNetwork,
  getDoc,
  getDocFromCache,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';

const uid = 'test-owner';
const id = 'a'.repeat(64);
const otherId = 'b'.repeat(64);
const notePath = `users/${uid}/notes/line_${id}`;
const inboxPath = `users/${uid}/lineInbox/${id}`;
const receiptPath = `users/${uid}/lineReceipts/${id}`;
const configPath = `users/${uid}/lineConfig/current`;
const now = Timestamp.fromMillis(1000);
const inbox = { version: 1, keyId: 'test-key', wrappedKey: 'dGVzdA==', iv: 'dGVzdA==', ciphertext: 'dGVzdA==', receivedAt: now };
const imported = { state: 'imported', completedAt: now };
const cancelled = { state: 'cancelled', cancelledAt: now };
let env;
let owner;

function note(createdAt = serverTimestamp()) {
  return {
    title: 'Test',
    tags: ['LINE'],
    iv: 'dGVzdA==',
    ciphertext: 'dGVzdA==',
    encVersion: 1,
    createdAt,
    updatedAt: serverTimestamp(),
    isDeleted: false,
    isPinned: false,
    sortOrder: 1,
  };
}

const seed = (path, data) => env.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore(), path), data));

function writeImport(write, db, {
  createNote = true,
  createReceipt = true,
  removeInbox = true,
  receiptId = id,
  receipt = { state: 'imported', completedAt: serverTimestamp() },
  noteFields = note(),
} = {}) {
  if (createNote) write.set(doc(db, notePath), noteFields);
  if (createReceipt) write.set(doc(db, `users/${uid}/lineReceipts/${receiptId}`), receipt);
  if (removeInbox) write.delete(doc(db, inboxPath));
}

function commitImport(db = owner, options) {
  const batch = writeBatch(db);
  writeImport(batch, db, options);
  return batch.commit();
}

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-secure-sync-memo' });
});
after(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  owner = env.authenticatedContext(uid).firestore();
});

test('the owner can atomically import through a transaction (T07, T23)', async () => {
  await seed(inboxPath, inbox);
  await runTransaction(owner, async (transaction) => {
    assert.equal((await transaction.get(doc(owner, inboxPath))).exists(), true);
    assert.equal((await transaction.get(doc(owner, notePath))).exists(), false);
    assert.equal((await transaction.get(doc(owner, receiptPath))).exists(), false);
    writeImport(transaction, owner);
  });
  const saved = (await getDoc(doc(owner, notePath))).data();
  const receipt = (await getDoc(doc(owner, receiptPath))).data();
  assert.equal(saved.title, 'Test');
  assert.equal(receipt.state, 'imported');
  assert(saved.createdAt.isEqual(receipt.completedAt));
  assert.equal((await getDoc(doc(owner, inboxPath))).exists(), false);
});

test('a partial commit or a mismatched receipt is denied (T10, T23)', async () => {
  await seed(inboxPath, inbox);
  const steps = ['createNote', 'createReceipt', 'removeInbox'];
  for (const step of steps) {
    await assertFails(commitImport(owner, { [step]: false }));
    await assertFails(commitImport(owner, Object.fromEntries(steps.map((name) => [name, name === step]))));
  }
  await assertFails(commitImport(owner, { receiptId: otherId }));
  assert.equal((await getDoc(doc(owner, inboxPath))).exists(), true);
  assert.equal((await getDoc(doc(owner, notePath))).exists(), false);
  assert.equal((await getDoc(doc(owner, receiptPath))).exists(), false);
});

test('the import requires an existing Inbox and validates both new documents (T23)', async () => {
  await assertFails(commitImport());
  await seed(inboxPath, inbox);
  await assertFails(commitImport(owner, { noteFields: { ...note(), encVersion: 2 } }));
  await assertFails(commitImport(owner, { noteFields: { ...note(), tags: [] } }));
  await assertFails(commitImport(owner, { receipt: { state: 'imported', completedAt: now } }));
  await assertFails(commitImport(owner, { receipt: { ...cancelled } }));
  await assertFails(commitImport(owner, {
    receipt: { state: 'imported', completedAt: serverTimestamp(), extra: true },
  }));
});

test('an existing note or receipt cannot satisfy the import transition (T07, T09, T23)', async () => {
  await seed(inboxPath, inbox);
  await seed(notePath, { ...note(now), title: 'Edited' });
  await assertFails(commitImport());
  await assertFails(commitImport(owner, { createNote: false }));
  assert.equal((await getDoc(doc(owner, notePath))).data().title, 'Edited');

  await deleteDoc(doc(owner, notePath));
  await seed(receiptPath, imported);
  await assertFails(commitImport());
  await assertFails(commitImport(owner, { createReceipt: false }));
  assert.equal((await getDoc(doc(owner, inboxPath))).exists(), true);
});

test('only the owner can read LINE data and clients cannot write server-owned fields (T10)', async () => {
  await seed(configPath, { status: 'linked' });
  await seed(inboxPath, inbox);
  await seed(receiptPath, imported);
  const nonOwners = [env.authenticatedContext('test-other').firestore(), env.unauthenticatedContext().firestore()];
  for (const path of [configPath, inboxPath, receiptPath]) {
    assert.equal((await getDoc(doc(owner, path))).exists(), true);
    for (const nonOwner of nonOwners) await assertFails(getDoc(doc(nonOwner, path)));
  }
  for (const nonOwner of nonOwners) await assertFails(commitImport(nonOwner));
  await assertFails(updateDoc(doc(owner, configPath), { status: 'unlinked' }));
  await assertFails(deleteDoc(doc(owner, configPath)));
  await assertFails(setDoc(doc(owner, inboxPath), inbox));
  await assertFails(setDoc(doc(owner, `users/${uid}/lineInbox/${otherId}`), inbox));
  await assertFails(setDoc(doc(owner, receiptPath), cancelled));
  await assertFails(deleteDoc(doc(owner, receiptPath)));

  const serverPaths = [
    'lineBindings/test', 'lineUidBindings/test', 'linePairingControl/test', 'linePairing/test',
    'lineLinkTokens/test', 'lineLinkThrottle/test', 'lineQuota/test/days/2000-01-01', 'lineMessageRoutes/test',
  ];
  for (const path of serverPaths) {
    await seed(path, { test: true });
    await assertFails(getDoc(doc(owner, path)));
    await assertFails(setDoc(doc(owner, path), { test: false }));
  }
});

test('ordinary notes and uncancelled LINE notes retain edits, trash, restore and delete (T15)', async () => {
  const ordinary = doc(owner, `users/${uid}/notes/ordinary`);
  const lineNote = doc(owner, notePath);
  await setDoc(ordinary, { ...note(), tags: [] });
  await seed(inboxPath, inbox);
  await commitImport();
  for (const ref of [ordinary, lineNote]) {
    await updateDoc(ref, { title: 'Edited', tags: ['test'], isPinned: true, sortOrder: -4 });
    await assertFails(updateDoc(ref, { createdAt: now }));
    await updateDoc(ref, { isDeleted: true, updatedAt: serverTimestamp() });
    assert.equal((await getDoc(ref)).data().isDeleted, true);
    await updateDoc(ref, { isDeleted: false, updatedAt: serverTimestamp() });
    await deleteDoc(ref);
    assert.equal((await getDoc(ref)).exists(), false);
  }
  assert.equal((await getDoc(doc(owner, receiptPath))).data().state, 'imported');
});

test('a cancelled receipt blocks updates and an offline set from recreating a deleted note (T09)', async () => {
  const ref = doc(owner, notePath);
  await seed(notePath, note(now));
  await seed(receiptPath, cancelled);
  await assertFails(updateDoc(ref, { title: 'Stale edit' }));
  const cached = await getDoc(ref);
  await disableNetwork(owner);
  const rejectedWrite = assertFails(setDoc(ref, { ...cached.data(), title: 'Offline edit' }));
  assert.equal((await getDocFromCache(ref)).data().title, 'Offline edit');

  await env.withSecurityRulesDisabled((context) => deleteDoc(doc(context.firestore(), notePath)));
  await enableNetwork(owner);
  await rejectedWrite;
  assert.equal((await getDoc(ref)).exists(), false);
  await seed(inboxPath, inbox);
  await assertFails(commitImport());
});

test('a batch with 20 imported note updates and an ordinary update is allowed (T15)', async () => {
  const updates = writeBatch(owner);
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    const batch = writeBatch(db);
    for (let index = 0; index < 20; index += 1) {
      const itemId = index.toString(16).padStart(64, '0');
      const path = `users/${uid}/notes/line_${itemId}`;
      batch.set(doc(db, path), note(now));
      batch.set(doc(db, `users/${uid}/lineReceipts/${itemId}`), imported);
      updates.update(doc(owner, path), { sortOrder: index });
    }
    await batch.commit();
  });
  const ordinary = doc(owner, `users/${uid}/notes/ordinary`);
  await setDoc(ordinary, note());
  updates.update(ordinary, { sortOrder: 20 });
  await updates.commit();
});
