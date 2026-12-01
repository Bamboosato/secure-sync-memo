import { beforeAll, describe, expect, it } from 'vitest';
import { encryptLineInbox } from '../../functions/lineCrypto.ts';
import {
  lineInboxAad,
  type LineInboxContext,
  type LineInboxEnvelope,
  type LineKeyMaterial,
} from '../../functions/lineProtocol.ts';
import {
  base64ToBytes, bytesToBase64, deriveKekFromPassphrase, exportRecoveryKey, generateDek, generateSalt,
  importRecoveryKey, unwrapDek, wrapDek,
} from './crypto';
import { createLineKeyMaterial, decryptLineInbox, openLinePrivateKey } from './lineCrypto';

const plaintext = '\ufeff受信テスト🙂\r\nhttps://example.test/';
let material: LineKeyMaterial;
let privateKey: CryptoKey;
let context: LineInboxContext;
let envelope: LineInboxEnvelope;
let otherDek: CryptoKey;

beforeAll(async () => {
  const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  otherDek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  material = await createLineKeyMaterial(dek);
  privateKey = await openLinePrivateKey(material, dek);
  context = { uid: 'test-uid', id: 'a'.repeat(64), keyId: material.keyId };
  envelope = encryptLineInbox(plaintext, material.publicKeySpki, context);
});

function flipLastByte(base64: string): string {
  const bytes = base64ToBytes(base64);
  bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
  return bytesToBase64(bytes);
}

describe('LINE Inbox cryptography', () => {
  it('fixes the AAD order, version, JSON escaping, and UTF-8 encoding', () => {
    const bytes = lineInboxAad({ uid: '利', id: 'id"test', keyId: 'key' });
    expect(Buffer.from(bytes).toString('hex')).toBe('5b312c22e588a9222c2269645c2274657374222c226b6579225d');
  });

  it('round-trips Node encryption into Web Crypto with a non-extractable DEK', async () => {
    expect(privateKey.extractable).toBe(false);
    await expect(decryptLineInbox(envelope, context, privateKey)).resolves.toBe(plaintext);
    expect(base64ToBytes(envelope.wrappedKey)).toHaveLength(256);
    expect(base64ToBytes(envelope.iv)).toHaveLength(12);
    expect(base64ToBytes(envelope.ciphertext)).toHaveLength(new TextEncoder().encode(plaintext).length + 16);
  });

  it('refuses the wrong DEK and the wrong RSA private key', async () => {
    await expect(openLinePrivateKey(material, otherDek)).rejects.toThrow();
    const otherMaterial = await createLineKeyMaterial(otherDek);
    const otherPrivateKey = await openLinePrivateKey(otherMaterial, otherDek);
    await expect(decryptLineInbox(envelope, context, otherPrivateKey)).rejects.toThrow();
  });

  it('rejects AAD changes to UID, message ID or key ID', async () => {
    await expect(decryptLineInbox(envelope, { ...context, uid: 'other-uid' }, privateKey)).rejects.toThrow();
    await expect(decryptLineInbox(envelope, { ...context, id: 'b'.repeat(64) }, privateKey)).rejects.toThrow();
    const changed = { keyId: 'other-key' };
    await expect(decryptLineInbox(envelope, { ...context, ...changed }, privateKey)).rejects.toThrow();
    await expect(decryptLineInbox({ ...envelope, ...changed }, { ...context, ...changed }, privateKey)).rejects.toThrow();
  });

  it('rejects a corrupted ciphertext or tag, IV, wrapped key, or unknown version', async () => {
    for (const field of ['ciphertext', 'iv', 'wrappedKey'] as const) {
      const changed = { ...envelope, [field]: flipLastByte(envelope[field]) };
      await expect(decryptLineInbox(changed, context, privateKey)).rejects.toThrow();
    }
    await expect(decryptLineInbox({ ...envelope, version: 2 }, context, privateKey)).rejects.toThrow();
  });

  it('opens the same LINE Inbox after recovery and passphrase rewrap on another session', async () => {
    const original = await generateDek();
    const lineKey = await createLineKeyMaterial(original);
    const target = { ...context, keyId: lineKey.keyId };
    const inbox = encryptLineInbox(plaintext, lineKey.publicKeySpki, target);
    const recovery = await exportRecoveryKey(original);
    const recovered = await importRecoveryKey(recovery, true);
    const nextKek = await deriveKekFromPassphrase('Synthetic new passphrase', generateSalt(16), 1000);
    const wrapped = await wrapDek(recovered, nextKek);
    const newSession = await unwrapDek(wrapped, nextKek, false);
    const restoredPrivateKey = await openLinePrivateKey(lineKey, newSession);
    expect(newSession.extractable).toBe(false);
    expect(restoredPrivateKey.extractable).toBe(false);
    await expect(decryptLineInbox(inbox, target, restoredPrivateKey)).resolves.toBe(plaintext);
  });
});
