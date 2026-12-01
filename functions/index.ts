import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { error as logError, warn as logWarning } from 'firebase-functions/logger';
import { defineBoolean, defineSecret, defineString } from 'firebase-functions/params';
import { HttpsError, onCall, onRequest, type CallableRequest } from 'firebase-functions/v2/https';
import { LineApi } from './lineApi.ts';
import { LineInboxService } from './lineInbox.ts';
import { LinePairingService } from './linePairing.ts';
import { appLinkUrl, createLineWebhook } from './lineWebhook.ts';

initializeApp();

const enabled = defineBoolean('LINE_INTEGRATION_ENABLED', { default: false });
const receivingEnabled = defineBoolean('LINE_RECEIVING_ENABLED', { default: false });
const channelId = defineString('LINE_CHANNEL_ID', { default: '' });
const appOrigin = defineString('LINE_APP_ORIGIN', { default: '' });
const DEFAULT_DAILY_LIMIT = 100;
const DEFAULT_LINK_LIMIT = 3;
const dailyLimit = defineString('LINE_DAILY_LIMIT', { default: String(DEFAULT_DAILY_LIMIT) });
const linkLimit = defineString('LINE_LINK_LIMIT', { default: String(DEFAULT_LINK_LIMIT) });
const channelSecret = defineSecret('LINE_CHANNEL_SECRET');
const accessToken = defineSecret('LINE_CHANNEL_ACCESS_TOKEN');
const linkCommand = defineSecret('LINE_LINK_COMMAND');
const runtime = { region: 'asia-northeast1', maxInstances: 3, timeoutSeconds: 60 } as const;

function positiveLimit(input: string, fallback: number): number {
  const value = input === '' ? fallback : Number(input);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('Invalid LINE rate limit configuration.');
  return value;
}

export const lineWebhook = onRequest({
  ...runtime,
  cors: false,
  secrets: [channelSecret, accessToken, linkCommand],
}, async (request, response) => {
  response.set('Cache-Control', 'no-store');
  if (!enabled.value()) {
    response.sendStatus(404);
    return;
  }
  try {
    const channel = channelId.value();
    const secret = channelSecret.value();
    const token = accessToken.value();
    if (!/^\d+$/.test(channel) || !secret || !token) throw new Error('LINE channel configuration is incomplete.');
    const db = getFirestore();
    const handle = createLineWebhook({
      channelId: channel,
      channelSecret: secret,
      appLinkUrl: appLinkUrl(appOrigin.value()),
      linkCommand: linkCommand.value(),
      receivingEnabled: receivingEnabled.value(),
      linkLimit: positiveLimit(linkLimit.value(), DEFAULT_LINK_LIMIT),
      pairing: new LinePairingService(db),
      inbox: new LineInboxService(db, positiveLimit(dailyLimit.value(), DEFAULT_DAILY_LIMIT)),
      api: new LineApi(token),
      log: (event, count) => logWarning(event, { count }),
    });
    const status = await handle(request.method, request.get('x-line-signature'), request.rawBody);
    if (status === 405) response.set('Allow', 'POST');
    response.status(status).end();
  } catch {
    logError('line-webhook-unavailable');
    response.status(503).end();
  }
});

function ownerCallable<T>(pairing: boolean, run: (uid: string, data: unknown) => Promise<T>) {
  return onCall(runtime, async (request: CallableRequest<unknown>) => {
    request.rawRequest.res?.setHeader('Cache-Control', 'no-store');
    if (!enabled.value() || (pairing && !receivingEnabled.value())) {
      throw new HttpsError('unavailable', 'LINE連携は現在停止中です。');
    }
    const { auth } = request;
    if (!auth?.uid || auth.uid.includes('/')) throw new HttpsError('unauthenticated', 'ログインが必要です。');
    if (pairing && auth.token.firebase?.sign_in_provider !== 'google.com') {
      throw new HttpsError('permission-denied', 'Googleアカウントでログインしてください。');
    }
    try {
      return await run(auth.uid, request.data);
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      logError('line-callable-unavailable');
      throw new HttpsError('unavailable', 'LINE連携の処理を完了できませんでした。');
    }
  });
}

export const lineBeginPairing = ownerCallable(true, (uid, data) =>
  new LinePairingService(getFirestore()).begin(uid, (data as { linkToken?: unknown } | null)?.linkToken));

export const linePreparePairing = ownerCallable(true, (uid, data) =>
  new LinePairingService(getFirestore()).prepare(uid, data));

export const lineUnlink = ownerCallable(false, async (uid) => {
  await new LinePairingService(getFirestore()).unlink(uid);
  return { unlinked: true };
});

export const lineDiscardInbox = ownerCallable(false, (uid, data) =>
  new LineInboxService(getFirestore(), DEFAULT_DAILY_LIMIT).discard(uid, data));
