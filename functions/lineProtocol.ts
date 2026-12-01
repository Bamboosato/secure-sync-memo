export const LINE_ENVELOPE_VERSION = 1;
export const LINE_RSA_BITS = 2048;
export const LINE_RSA_HASH = 'SHA-256';
export const LINE_AES_BITS = 256;
export const LINE_IV_BYTES = 12;
export const LINE_TAG_BITS = 128;

export interface LineInboxContext {
  uid: string;
  id: string;
  keyId: string;
}

export interface LineInboxEnvelope {
  version: number;
  keyId: string;
  wrappedKey: string;
  iv: string;
  ciphertext: string;
}

export interface LineKeyMaterial {
  keyId: string;
  publicKeySpki: string;
  privateKeyIv: string;
  privateKeyCiphertext: string;
}

export function lineInboxAad({ uid, id, keyId }: LineInboxContext): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify([LINE_ENVELOPE_VERSION, uid, id, keyId]));
}
