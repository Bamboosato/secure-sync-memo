import {
  LINE_AES_BITS,
  LINE_ENVELOPE_VERSION,
  LINE_IV_BYTES,
  LINE_RSA_BITS,
  LINE_RSA_HASH,
  LINE_TAG_BITS,
  lineInboxAad,
  type LineInboxContext,
  type LineInboxEnvelope,
  type LineKeyMaterial,
} from '../../functions/lineProtocol.ts';
import { base64ToBytes, bytesToBase64, decryptText, encryptText } from './crypto';

const rsa = { name: 'RSA-OAEP', hash: LINE_RSA_HASH };

export async function createLineKeyMaterial(dek: CryptoKey): Promise<LineKeyMaterial> {
  const { subtle } = crypto;
  const { publicKey, privateKey } = await subtle.generateKey({
    ...rsa,
    modulusLength: LINE_RSA_BITS,
    publicExponent: new Uint8Array([1, 0, 1]),
  }, true, ['wrapKey', 'unwrapKey']);
  const spki = await subtle.exportKey('spki', publicKey);
  const pkcs8 = await subtle.exportKey('pkcs8', privateKey);
  const encrypted = await encryptText(bytesToBase64(new Uint8Array(pkcs8)), dek);

  return {
    keyId: crypto.randomUUID(),
    publicKeySpki: bytesToBase64(new Uint8Array(spki)),
    privateKeyIv: encrypted.iv,
    privateKeyCiphertext: encrypted.ciphertext,
  };
}

export async function openLinePrivateKey(
  material: Pick<LineKeyMaterial, 'privateKeyIv' | 'privateKeyCiphertext'>,
  dek: CryptoKey,
): Promise<CryptoKey> {
  const pkcs8 = await decryptText(material.privateKeyCiphertext, material.privateKeyIv, dek);
  return crypto.subtle.importKey('pkcs8', base64ToBytes(pkcs8), rsa, false, ['unwrapKey']);
}

export async function decryptLineInbox(
  envelope: LineInboxEnvelope,
  context: LineInboxContext,
  privateKey: CryptoKey,
): Promise<string> {
  if (envelope.version !== LINE_ENVELOPE_VERSION || envelope.keyId !== context.keyId) {
    throw new Error('Unsupported LINE inbox version or key.');
  }

  const iv = base64ToBytes(envelope.iv);
  const wrappedKey = base64ToBytes(envelope.wrappedKey);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  if (iv.byteLength !== LINE_IV_BYTES || wrappedKey.byteLength !== LINE_RSA_BITS / 8 ||
      ciphertext.byteLength < LINE_TAG_BITS / 8) {
    throw new Error('Invalid LINE inbox envelope.');
  }

  const { subtle } = crypto;
  const key = await subtle.unwrapKey(
    'raw', wrappedKey, privateKey, rsa, { name: 'AES-GCM' }, false, ['decrypt'],
  );
  if ((key.algorithm as AesKeyAlgorithm).length !== LINE_AES_BITS) {
    throw new Error('Invalid LINE inbox AES key length.');
  }
  const plaintext = await subtle.decrypt({
    name: 'AES-GCM',
    iv,
    additionalData: lineInboxAad(context),
    tagLength: LINE_TAG_BITS,
  }, key, ciphertext);

  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(plaintext);
}
