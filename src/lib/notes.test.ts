import {
  type DocumentData, type Firestore, type WriteBatch, Timestamp, serverTimestamp, setDoc, writeBatch,
} from 'firebase/firestore';
import { describe, expect, it, vi } from 'vitest';
import { lineNoteId } from '../../functions/lineData.ts';
import { createLineNoteDoc, decryptNoteBody, saveNote, updateNoteSortOrders } from './notes';

vi.mock('./firebase', async () => {
  const { initializeApp } = await import('firebase/app');
  const { getFirestore } = await import('firebase/firestore');
  return { db: getFirestore(initializeApp({ projectId: 'demo-secure-sync-memo' })) };
});

vi.mock('firebase/firestore', async (importOriginal) => {
  const firestore = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...firestore,
    setDoc: vi.fn().mockResolvedValue(undefined),
    writeBatch: vi.fn((db: Firestore) => {
      const batch = firestore.writeBatch(db);
      vi.spyOn(batch, 'update');
      vi.spyOn(batch, 'commit').mockResolvedValue(undefined);
      return batch;
    }),
  };
});

const createDek = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

describe('encrypted note documents', () => {
  it('saves an existing note with its original timestamp, normalized metadata and encrypted body', async () => {
    const dek = await createDek();
    const createdAt = Timestamp.fromMillis(1000);
    await expect(saveNote('test-owner', {
      id: 'existing-note',
      title: '  Test note  ',
      tags: [' one ', 'one', ' ', 'x'.repeat(65)],
      body: 'ordinary test body',
      isPinned: true,
      sortOrder: -8,
      existingCreatedAt: createdAt,
    }, dek)).resolves.toBe('existing-note');

    const [ref, written] = vi.mocked(setDoc<DocumentData, DocumentData>).mock.calls[0]!;
    expect(ref.path).toBe('users/test-owner/notes/existing-note');
    expect(written).toEqual({
      title: 'Test note',
      tags: ['one', 'x'.repeat(64)],
      iv: expect.any(String),
      ciphertext: expect.any(String),
      encVersion: 1,
      createdAt,
      updatedAt: serverTimestamp(),
      isDeleted: false,
      isPinned: true,
      sortOrder: -8,
    });
    await expect(decryptNoteBody({ ciphertext: written.ciphertext, iv: written.iv }, dek))
      .resolves.toBe('ordinary test body');
  });

  it('prepares the imported note with normal encryption and transaction timestamps', async () => {
    const dek = await createDek();
    const title = 'LINE test';
    const body = ' test body\n';
    const written = await createLineNoteDoc({ title, body }, 2, dek);
    expect(written).toEqual({
      title,
      tags: ['LINE'],
      iv: expect.any(String),
      ciphertext: expect.any(String),
      encVersion: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      isDeleted: false,
      isPinned: false,
      sortOrder: 2,
    });
    await expect(decryptNoteBody(written, dek)).resolves.toBe(body);
  });
});

it('splits sort updates at the LINE receipt read limit while preserving update order', async () => {
  const updates = Array.from({ length: 21 }, (_, index) => ({
    id: lineNoteId(index.toString(16).padStart(64, '0')),
    sortOrder: index,
  }));
  updates.splice(20, 0, { id: 'ordinary-note', sortOrder: 99 });
  await updateNoteSortOrders('test-owner', updates);

  const batches: WriteBatch[] = vi.mocked(writeBatch).mock.results.map(({ value }) => value);
  expect(batches).toHaveLength(2);
  expect(batches[0]!.update).toHaveBeenCalledTimes(21);
  expect(batches[1]!.update).toHaveBeenCalledTimes(1);
  expect(batches.flatMap((batch) =>
    vi.mocked(batch.update).mock.calls.map(([ref]) => ref.id),
  )).toEqual(updates.map(({ id }) => id));
  for (const batch of batches) expect(batch.commit).toHaveBeenCalledOnce();
});
