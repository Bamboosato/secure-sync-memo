import type { LineInboxEnvelope, LineKeyMaterial } from './lineProtocol.ts';

export const linePaths = {
  config: (uid: string) => `users/${uid}/lineConfig/current`,
  inbox: (uid: string, id: string) => `users/${uid}/lineInbox/${id}`,
  receipt: (uid: string, id: string) => `users/${uid}/lineReceipts/${id}`,
  binding: (lineKey: string) => `lineBindings/${lineKey}`,
  uidBinding: (uid: string) => `lineUidBindings/${uid}`,
  pairingControl: (uid: string) => `linePairingControl/${uid}`,
  pairing: (nonceHash: string) => `linePairing/${nonceHash}`,
  linkToken: (tokenHash: string) => `lineLinkTokens/${tokenHash}`,
  throttle: (lineKey: string) => `lineLinkThrottle/${lineKey}`,
  quota: (uid: string, jstDate: string) => `lineQuota/${uid}/days/${jstDate}`,
  route: (id: string) => `lineMessageRoutes/${id}`,
};

export function lineNoteId(id: string): string {
  return `line_${id}`;
}

export function isLineNoteId(noteId: string): boolean {
  return /^line_[0-9a-f]{64}$/.test(noteId);
}

type LineBindingStatus = 'linked' | 'unlinked';

export interface LineConfig<Timestamp> extends LineKeyMaterial {
  status: LineBindingStatus;
  updatedAt: Timestamp;
}

export interface LineInbox<Timestamp> extends LineInboxEnvelope {
  receivedAt: Timestamp;
}

export type LineReceipt<Timestamp> =
  | { state: 'imported'; completedAt: Timestamp }
  | { state: 'cancelled'; completedAt?: Timestamp; cancelledAt: Timestamp };

interface Binding<Timestamp> {
  keyId: string;
  bindingId: string;
  status: LineBindingStatus;
  linkedAt: Timestamp;
}

export interface LineBinding<Timestamp> extends Binding<Timestamp> {
  uid: string;
}

export interface LineUidBinding<Timestamp> extends Binding<Timestamp> {
  lineKey: string;
}

export interface LinePairingControl<Timestamp> {
  pairingGeneration: number;
  invalidatedAt?: Timestamp;
}

export interface LinePairing<Timestamp> {
  uid: string;
  lineKey: string;
  pairingGeneration: number;
  lineBindingId: string | null;
  keyId: string;
  candidatePublicKeySpki: string;
  candidatePrivateKeyIv: string;
  candidatePrivateKeyCiphertext: string;
  expiresAt: Timestamp;
}

export interface LineLinkToken<Timestamp> {
  lineKey: string;
  issuedAt: Timestamp;
  expiresAt: Timestamp;
  preparation?: { uid: string; pairingGeneration: number; lineBindingId: string | null; submitted: boolean };
}

export interface LineLinkThrottle<Timestamp> {
  windowStart: Timestamp;
  count: number;
  expiresAt: Timestamp;
}

export interface LineQuota {
  count: number;
}

export type LineMessageRoute =
  | { state: 'received' | 'quota-rejected' | 'discarded' | 'cancelled'; lineKey: string; uid: string; bindingId: string }
  | { state: 'cancelled'; lineKey: string; uid?: never; bindingId?: never };
