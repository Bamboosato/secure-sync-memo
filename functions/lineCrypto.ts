import { constants, createCipheriv, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto';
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
} from './lineProtocol.ts';

export function readLinePublicKey(publicKeySpki: string) {
  const publicKey = createPublicKey({
    key: Buffer.from(publicKeySpki, 'base64'),
    format: 'der',
    type: 'spki',
  });
  if (publicKey.asymmetricKeyType !== 'rsa' ||
      publicKey.asymmetricKeyDetails?.modulusLength !== LINE_RSA_BITS) {
    throw new Error('Invalid LINE inbox public key.');
  }
  return publicKey;
}

export function encryptLineInbox(
  text: string,
  publicKeySpki: string,
  context: LineInboxContext,
): LineInboxEnvelope {
  const publicKey = readLinePublicKey(publicKeySpki);
  const key = randomBytes(LINE_AES_BITS / 8);
  const iv = randomBytes(LINE_IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: LINE_TAG_BITS / 8 });
  cipher.setAAD(lineInboxAad(context));
  const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  const wrappedKey = publicEncrypt({
    key: publicKey,
    padding: constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash: LINE_RSA_HASH,
  }, key);

  return {
    version: LINE_ENVELOPE_VERSION,
    keyId: context.keyId,
    wrappedKey: wrappedKey.toString('base64'),
    iv: iv.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}
