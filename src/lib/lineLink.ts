import { app, auth, db, useLocalEmulators } from './firebase';
import { doc, getDocFromServer } from 'firebase/firestore';
import { linePaths } from '../../functions/lineData.ts';
import type { LineKeyMaterial } from '../../functions/lineProtocol.ts';
import { createLineKeyMaterial, openLinePrivateKey } from './lineCrypto';

export const lineEnabled = import.meta.env.VITE_LINE_INTEGRATION_ENABLED === 'true';
export interface LineLaunch {
  token: string | null;
}

export function readLineLaunch(pathname: string, hash: string): LineLaunch | null {
  if (pathname !== '/line-link' && pathname !== '/line-link/') return null;
  const tokens = new URLSearchParams(hash.slice(1)).getAll('lineLinkToken');
  const token = tokens.length === 1 ? tokens[0] : undefined;
  return { token: token && /^[!-~]{1,512}$/.test(token) ? token : null };
}

export function captureLineLaunch(): LineLaunch | null {
  const launch = readLineLaunch(window.location.pathname, window.location.hash);
  if (!launch) return null;
  // Strip the fragment before React mounts, including when the server disabled LINE integration.
  try {
    window.history.replaceState(null, '', '/');
    return lineEnabled ? launch : null;
  } catch {
    window.location.replace('/');
    return null;
  }
}

let functionsClient: Promise<import('firebase/functions').Functions> | undefined;

async function call<Response>(name: string, payload: object, current: () => boolean): Promise<Response> {
  const { getFunctions, connectFunctionsEmulator, httpsCallable } = await import('firebase/functions');
  functionsClient ??= Promise.resolve().then(() => {
    const client = getFunctions(app, 'asia-northeast1');
    if (useLocalEmulators) connectFunctionsEmulator(client, '127.0.0.1', 5001);
    return client;
  });
  const client = await functionsClient;
  if (!current()) throw new Error('LINE session changed.');
  return (await httpsCallable<object, Response>(client, name)(payload)).data;
}

export async function prepareLineLink(uid: string, dek: CryptoKey, linkToken: string, active: () => boolean) {
  const current = () => active() && auth.currentUser?.uid === uid;
  const { existingKeyId } = await call<{ existingKeyId: string | null }>('lineBeginPairing', { linkToken }, current);
  if (!current()) return null;
  let candidateKey: LineKeyMaterial | undefined;
  if (existingKeyId) {
    const key = (await getDocFromServer(doc(db, linePaths.config(uid)))).data() as LineKeyMaterial | undefined;
    if (!current()) return null;
    if (!key || key.keyId !== existingKeyId) throw new Error('LINE key changed.');
    await openLinePrivateKey(key, dek);
  } else {
    candidateKey = await createLineKeyMaterial(dek);
  }
  if (!current()) return null;
  const { accountLinkUrl } = await call<{ accountLinkUrl: string }>('linePreparePairing', {
    linkToken, consentVersion: 1, keyId: existingKeyId ?? candidateKey?.keyId,
    ...(candidateKey ? { candidateKey } : {}),
  }, current);
  if (!current()) return null;
  const url = new URL(accountLinkUrl);
  if (url.origin !== 'https://access.line.me' || url.username || url.password ||
      url.pathname !== '/dialog/bot/accountLink' || url.searchParams.get('linkToken') !== linkToken ||
      !/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('nonce') ?? '')) {
    throw new Error('Unexpected LINE link URL.');
  }
  return url.toString();
}

export async function unlinkLine(uid: string): Promise<void> {
  await call('lineUnlink', {}, () => auth.currentUser?.uid === uid);
}

export async function discardLineInbox(uid: string, ids: string[], active: () => boolean): Promise<number> {
  let count = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const result = await call<{ discarded: number }>(
      'lineDiscardInbox', { confirmed: true, ids: ids.slice(i, i + 100) }, () => active() && auth.currentUser?.uid === uid,
    );
    count += result.discarded;
  }
  return count;
}

export function lineOfficialAccountUrl(input: string | undefined): string | null {
  if (!input) return null;
  try {
    const url = new URL(input);
    if (!['https://line.me', 'https://lin.ee'].includes(url.origin) || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}
