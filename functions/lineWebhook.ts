import { createHmac, timingSafeEqual } from 'node:crypto';
import type { LineApi } from './lineApi.ts';
import type { LineInboxService } from './lineInbox.ts';
import { isLineEventTimestamp } from './lineInbox.ts';
import { lineBindingKey, lineMessageId } from './lineIdentity.ts';
import type { LinePairingService } from './linePairing.ts';

const LINE_USER_ID = /^U[0-9a-f]{32}$/;
const RECEIVED = 'メモを受信しました。アプリのロック解除後に自動保存されます。';

interface LineEvent {
  webhookEventId?: unknown;
  type?: unknown;
  mode?: unknown;
  timestamp?: unknown;
  source?: { type?: unknown; userId?: unknown };
  message?: { id?: unknown; type?: unknown; text?: unknown };
  unsend?: { messageId?: unknown };
  link?: { result?: unknown; nonce?: unknown };
  replyToken?: unknown;
}

interface WebhookOptions {
  channelId: string;
  channelSecret: string;
  appLinkUrl: URL;
  linkCommand: string;
  receivingEnabled: boolean;
  linkLimit: number;
  pairing: Pick<LinePairingService, 'reserveLinkAttempt' | 'rememberLinkToken' | 'complete'>;
  inbox: Pick<LineInboxService, 'receive' | 'cancel'>;
  api: Pick<LineApi, 'issueLinkToken' | 'reply'>;
  log: (event: 'webhook-processing-failed' | 'line-reply-failed', count: number) => void;
  clock?: () => number;
}

function isMessageId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

export function appLinkUrl(origin: string): URL {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('LINE app origin must be a fixed HTTPS origin.');
  }
  return new URL('/line-link', url);
}

function validSignature(body: Buffer, signature: unknown, secret: string): boolean {
  if (!secret || typeof signature !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  const received = Buffer.from(signature, 'base64');
  return timingSafeEqual(expected, received) && received.toString('base64') === signature;
}

export function createLineWebhook(options: WebhookOptions) {
  const { channelId, channelSecret, receivingEnabled, pairing, inbox, api, log } = options;
  const linkCommand = options.linkCommand.trim();
  const clock = options.clock ?? Date.now;

  async function reply(event: LineEvent, text: string): Promise<void> {
    if (typeof event.replyToken !== 'string' || !event.replyToken) return;
    try {
      await api.reply(event.replyToken, text);
    } catch {
      log('line-reply-failed', 1);
    }
  }

  async function processEvent(event: LineEvent | null): Promise<void> {
    const lineUserId = event?.source?.userId;
    if (!event || event.mode !== 'active' || event.source?.type !== 'user' ||
        typeof lineUserId !== 'string' || !LINE_USER_ID.test(lineUserId)) return;
    const lineKey = lineBindingKey(channelId, lineUserId);
    if (event.type === 'unsend' && isMessageId(event.unsend?.messageId)) {
      await inbox.cancel(lineKey, lineMessageId(channelId, event.unsend.messageId));
      return;
    }
    if (!receivingEnabled) return;
    if (event.type === 'accountLink') {
      if (await pairing.complete(lineKey, event.link?.result, event.link?.nonce)) {
        await reply(event, 'LINE連携が完了しました。解除はメモアプリの設定から行えます。');
      }
      return;
    }
    const message = event.message;
    if (event.type !== 'message' || message?.type !== 'text' || !isMessageId(message.id) ||
        typeof message.text !== 'string' || !message.text.trim() || !isLineEventTimestamp(event.timestamp)) return;

    if (linkCommand && message.text.trim() === linkCommand) {
      if (!await pairing.reserveLinkAttempt(lineKey, options.linkLimit)) {
        await reply(event, '連携開始の上限に達しました。時間をおいて再度お試しください。');
        return;
      }
      const issuedAt = clock();
      const token = await api.issueLinkToken(lineUserId);
      if (token === null) {
        await reply(event, '連携を開始できませんでした。公式アカウントを友だち追加し、再度お試しください。');
        return;
      }
      await pairing.rememberLinkToken(token, lineKey, issuedAt);
      const url = new URL(options.appLinkUrl);
      // A URL fragment keeps the short-lived token out of the Hosting request and its logs.
      url.hash = new URLSearchParams({ lineLinkToken: token }).toString();
      await reply(event, `メモアプリでLINE連携を続けてください。\n${url.toString()}`);
      return;
    }

    const result = await inbox.receive(lineKey, lineMessageId(channelId, message.id), event.timestamp, message.text);
    if (result === 'received') await reply(event, RECEIVED);
    if (result === 'duplicate') await reply(event, 'このメモは受信済みです。');
    if (result === 'quota-rejected') await reply(event, '本日の受信上限に達したため、メモは保存されませんでした。');
  }

  return async (method: string, signature: unknown, rawBody: Buffer): Promise<number> => {
    if (method !== 'POST') return 405;
    if (!Buffer.isBuffer(rawBody) || !validSignature(rawBody, signature, channelSecret)) return 401;
    let payload: { events?: unknown } | null;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return 400;
    }
    if (!Array.isArray(payload?.events)) return 400;
    const seenEvents = new Set<string>();
    const events: Array<LineEvent | null> = payload.events.filter((event: LineEvent | null) => {
      const eventId = event?.webhookEventId;
      if (typeof eventId !== 'string' || !eventId) return true;
      if (seenEvents.has(eventId)) return false;
      seenEvents.add(eventId);
      return true;
    });
    const outcomes = await Promise.allSettled(events.map(processEvent));
    const failures = outcomes.filter(({ status }) => status === 'rejected').length;
    if (failures) {
      log('webhook-processing-failed', failures);
      return 503;
    }
    return 200;
  };
}
