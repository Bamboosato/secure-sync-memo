import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { LineApi } from '../lib/lineApi.js';
import { lineBindingKey, lineMessageId } from '../lib/lineIdentity.js';
import { appLinkUrl, createLineWebhook } from '../lib/lineWebhook.js';

const channelId = '10000';
const secret = 'synthetic-signature-fixture';
const userId = 'U' + 'a'.repeat(32);
const lineKey = lineBindingKey(channelId, userId);
const eventTime = 1_800_000_000_000;
const linkCommand = 'synthetic-pairing-command';

function message(id, text = 'Synthetic message') {
  return {
    type: 'message', mode: 'active', webhookEventId: `event-${id}`, timestamp: eventTime,
    source: { type: 'user', userId }, message: { type: 'text', id, text }, replyToken: `reply-${id}`,
  };
}

function sign(body) {
  return createHmac('sha256', secret).update(body).digest('base64');
}

function setup(options = {}) {
  const operations = [];
  const logEntries = [];
  const handle = createLineWebhook({
    channelId, channelSecret: secret, appLinkUrl: appLinkUrl('https://memo.example.test'),
    linkCommand: options.linkCommand ?? linkCommand,
    receivingEnabled: true, linkLimit: 3, clock: () => eventTime,
    pairing: {
      async reserveLinkAttempt(...args) { operations.push(['throttle', ...args]); return true; },
      async rememberLinkToken(...args) { operations.push(['remember', ...args]); },
      async complete(...args) { operations.push(['complete', ...args]); return true; },
      ...options.pairing,
    },
    inbox: {
      async receive(...args) { operations.push(['receive', ...args]); return 'received'; },
      async cancel(...args) { operations.push(['cancel', ...args]); },
      ...options.inbox,
    },
    api: {
      async issueLinkToken(...args) { operations.push(['issue', ...args]); return 'synthetic-link-token'; },
      async reply(...args) { operations.push(['reply', ...args]); },
      ...options.api,
    },
    log: (...args) => logEntries.push(args),
    ...('receivingEnabled' in options ? { receivingEnabled: options.receivingEnabled } : {}),
  });
  const send = async (events) => {
    const body = Buffer.from(JSON.stringify({ events }));
    return handle('POST', sign(body), body);
  };
  return { handle, send, operations, logEntries };
}

test('T03 verifies raw bytes before parsing and accepts an empty verification event list', async () => {
  const { handle, send, operations } = setup();
  const body = Buffer.from('{ "events": [] }');
  assert.equal(await handle('GET', sign(body), body), 405);
  assert.equal(await handle('POST', undefined, body), 401);
  assert.equal(await handle('POST', sign(body), Buffer.from('{"events":[]}')), 401);
  const invalidJson = Buffer.from('invalid JSON');
  assert.equal(await handle('POST', sign(invalidJson), invalidJson), 400);
  assert.equal(await send([]), 200);
  assert.deepEqual(operations, []);
});

test('T03 ignores non-user, non-text, malformed, standby and blank events', async () => {
  const { operations, send } = setup();
  const base = message('synthetic');
  assert.equal(await send([
    { ...base, webhookEventId: 'group', source: { type: 'group', userId } },
    { ...base, webhookEventId: 'missing', source: { type: 'user' } },
    { ...base, webhookEventId: 'inactive', mode: 'standby' },
    { ...base, webhookEventId: 'image', message: { ...base.message, type: 'image' } },
    { ...base, webhookEventId: 'bad-time', timestamp: 'bad timestamp' },
    message('blank', ' \n\t　'),
    null,
  ]), 200);
  assert.deepEqual(operations, []);
});

test('T04/T20 persists only via the token-store interface before replying with a fixed fragment URL', async () => {
  const { operations, send, logEntries } = setup();
  const event = message('start', ` ${linkCommand} `);
  assert.equal(await send([event, event]), 200);
  assert.deepEqual(operations.slice(0, 3), [
    ['throttle', lineKey, 3], ['issue', userId], ['remember', 'synthetic-link-token', lineKey, eventTime],
  ]);
  const url = new URL(operations[3][2].split('\n')[1]);
  assert.equal(url.origin, 'https://memo.example.test');
  assert.equal(url.pathname, '/line-link');
  assert.equal(url.search, '');
  assert.equal(url.hash, '#lineLinkToken=synthetic-link-token');
  assert.deepEqual(logEntries, []);
  assert.throws(() => appLinkUrl('http://memo.example.test'));
  assert.throws(() => appLinkUrl('https://memo.example.test/path'));
});

test('T04 handles non-matching text and the configured command embedded in a memo as ordinary text', async () => {
  const { operations, send } = setup();
  const ordinaryTexts = ['別の合図', `${linkCommand}予定`, `備忘録\n${linkCommand}`];
  assert.equal(await send(ordinaryTexts.map((text, i) => message(`ordinary-${i}`, text))), 200);
  assert.deepEqual(operations.filter(([name]) => name === 'receive').map(([, , , , text]) => text), ordinaryTexts);
  assert.deepEqual(operations.filter(([name]) => name !== 'receive' && name !== 'reply'), []);
});

test('T04 keeps receiving ordinary notes when the pairing command is blank', async () => {
  const { operations, send } = setup({ linkCommand: '   ' });
  assert.equal(await send([message('memo')]), 200);
  assert.deepEqual(operations.map(([name]) => name), ['receive', 'reply']);
});

test('T18 rejects a throttled link command before calling LINE or storing a token', async () => {
  const { operations, send } = setup({ pairing: { async reserveLinkAttempt() { return false; } } });
  assert.equal(await send([message('start', linkCommand)]), 200);
  assert.deepEqual(operations.map(([name]) => name), ['reply']);
});

test('T04/T19 only receiver pause gates new messages and linking, while unsend still reaches cancellation', async () => {
  const { operations, send } = setup({ receivingEnabled: false });
  const base = message('synthetic');
  const linkEvent = { ...base, type: 'accountLink', webhookEventId: 'link', link: { result: 'ok', nonce: 'fixture' } };
  const cancelEvent = { ...base, type: 'unsend', webhookEventId: 'cancel', unsend: { messageId: 'synthetic' } };
  assert.equal(await send([base, linkEvent, cancelEvent]), 200);
  assert.deepEqual(operations, [['cancel', lineKey, lineMessageId(channelId, 'synthetic')]]);

  const active = setup();
  assert.equal(await active.send([linkEvent]), 200);
  assert.deepEqual(active.operations[0], ['complete', lineKey, 'ok', 'fixture']);
  assert.match(active.operations[1][2], /解除/);
});

test('T14/T20 group of events finishes independent work and only logs sanitized failure counts', async () => {
  const failedId = lineMessageId(channelId, 'failed');
  const stored = new Set();
  const replies = [];
  let failStore = true;
  const { send, logEntries } = setup({
    inbox: {
      async receive(_key, id) {
        if (failStore && id === failedId) throw new Error('synthetic message and credential fixture');
        if (stored.has(id)) return 'duplicate';
        stored.add(id);
        return 'received';
      },
    },
    api: {
      async reply(token, text) {
        replies.push([token, text, stored.size]);
        if (failStore) throw new Error(token);
      },
    },
  });
  const events = [message('failed'), message('stored')];
  assert.equal(await send(events), 503);
  assert.deepEqual(logEntries, [['line-reply-failed', 1], ['webhook-processing-failed', 1]]);
  assert.equal(stored.size, 1);
  assert.equal(replies[0][2], 1);
  failStore = false;
  assert.equal(await send(events), 200);
  assert.equal(stored.size, 2);
  assert.match(replies.findLast(([token]) => token === 'reply-stored')[1], /受信済み/);
});

test('T20 the LINE adapter confines authentication and reply bodies to the official POST endpoints', async () => {
  const calls = [];
  const api = new LineApi('synthetic-adapter-credential', async (url, request) => {
    calls.push([url, request]);
    return Response.json({ linkToken: 'synthetic-link-token' });
  });
  assert.equal(await api.issueLinkToken(userId), 'synthetic-link-token');
  await api.reply('synthetic-reply-token', 'Synthetic test reply');
  assert.deepEqual(calls.map(([url]) => [url.origin, url.pathname, url.search]), [
    ['https://api.line.me', `/v2/bot/user/${userId}/linkToken`, ''],
    ['https://api.line.me', '/v2/bot/message/reply', ''],
  ]);
  for (const [, request] of calls) {
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.Authorization, 'Bearer synthetic-adapter-credential');
    assert.equal(request.redirect, 'error');
  }
  assert.equal(JSON.parse(calls[1][1].body).replyToken, 'synthetic-reply-token');
});
