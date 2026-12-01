import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, doc, getDoc, setDoc, type Firestore } from 'firebase/firestore';
import { encryptLineInbox } from '../../functions/lineCrypto.ts';
import { lineNoteId, linePaths } from '../../functions/lineData.ts';
import { createLineKeyMaterial } from './lineCrypto';
import { createLineEntryImporter, fetchLineInbox } from './lineInbox';
import { decryptNoteBody } from './notes';

vi.mock('./firebase', () => ({ db: undefined }));

const uid = 'line-client-test';
const id = 'a'.repeat(64);
const receivedAt = Timestamp.fromMillis(1000);
const asFirestore = (value: unknown) => value as Firestore;

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('LINE client transaction in the Firestore Emulator', () => {
  let env: RulesTestEnvironment;
  let dek: CryptoKey;
  let key: Awaited<ReturnType<typeof createLineKeyMaterial>>;

  beforeAll(async () => {
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')) {
      throw new Error('Use a local Firestore Emulator.');
    }
    env = await initializeTestEnvironment({ projectId: 'demo-secure-sync-memo' });
    dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    key = await createLineKeyMaterial(dek);
  });
  beforeEach(() => env.clearFirestore());
  afterAll(() => env?.cleanup());

  async function putInbox(messageId = id, text = ' Synthetic title\r\nSynthetic body') {
    const message = encryptLineInbox(text, key.publicKeySpki, { uid, id: messageId, keyId: key.keyId });
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), linePaths.inbox(uid, messageId)), { ...message, receivedAt }));
  }

  it('commits one ordinary encrypted memo when two clients import the same Inbox item', async () => {
    await putInbox();
    const first = asFirestore(env.authenticatedContext(uid).firestore());
    const second = asFirestore(env.authenticatedContext(uid).firestore());
    const [entry] = await fetchLineInbox(first, uid);
    const firstImport = createLineEntryImporter(first, uid, dek, key);
    const secondImport = createLineEntryImporter(second, uid, dek, key);
    const results = await Promise.all([firstImport(entry!, 10, () => true), secondImport(entry!, 11, () => true)]);
    expect(results.sort()).toEqual(['gone', 'imported']);
    const note = (await getDoc(doc(first, 'users', uid, 'notes', lineNoteId(id)))).data()!;
    const receipt = (await getDoc(doc(first, linePaths.receipt(uid, id)))).data()!;
    expect(note).toMatchObject({ title: 'Synthetic title', tags: ['LINE'], isPinned: false, encVersion: 1 });
    expect(note.createdAt.isEqual(receipt.completedAt)).toBe(true);
    expect(await decryptNoteBody({ iv: note.iv, ciphertext: note.ciphertext }, dek)).toBe('Synthetic body');
    expect(await fetchLineInbox(first, uid)).toEqual([]);
  });

  it('preserves a collision, skips missing or invalid entries and sorts tied receipts by id', async () => {
    const corruptId = 'b'.repeat(64);
    await putInbox(corruptId);
    await putInbox();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', uid, 'notes', lineNoteId(id)), { title: 'Existing synthetic edit' });
      await setDoc(doc(ctx.firestore(), linePaths.inbox(uid, corruptId)), { ciphertext: 'fixture', receivedAt });
    });
    const db = asFirestore(env.authenticatedContext(uid).firestore());
    const entries = await fetchLineInbox(db, uid);
    expect(entries.map(({ id: messageId }) => messageId)).toEqual([id, corruptId]);
    const importer = createLineEntryImporter(db, uid, dek, key);
    expect(await importer(entries[0]!, 10, () => false)).toBe('stopped');
    expect(await importer(entries[0]!, 10, () => true)).toBe('conflict');
    expect(await importer(entries[1]!, 10, () => true)).toBe('conflict');
    expect((await fetchLineInbox(db, uid))).toHaveLength(2);
    expect((await getDoc(doc(db, 'users', uid, 'notes', lineNoteId(id)))).data()?.title).toBe('Existing synthetic edit');
    expect((await getDoc(doc(db, linePaths.receipt(uid, id)))).exists()).toBe(false);
  });
});
