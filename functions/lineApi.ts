import { isLinkToken } from './linePairing.ts';

const API_ORIGIN = 'https://api.line.me';
const API_TIMEOUT_MS = 4_000;

export class LineApi {
  constructor(private readonly accessToken: string, private readonly request = fetch) {}

  async issueLinkToken(lineUserId: string): Promise<string | null> {
    const response = await this.post(`/v2/bot/user/${encodeURIComponent(lineUserId)}/linkToken`);
    if (response.status === 400 || response.status === 404) return null;
    if (!response.ok) throw new Error('LINE link token request failed.');
    const body = await response.json() as { linkToken?: unknown };
    if (!isLinkToken(body?.linkToken)) throw new Error('LINE link token response was invalid.');
    return body.linkToken;
  }

  async reply(replyToken: string, text: string): Promise<void> {
    const response = await this.post('/v2/bot/message/reply', {
      replyToken,
      messages: [{ type: 'text', text }],
    });
    if (!response.ok) throw new Error('LINE reply failed.');
  }

  private post(path: string, payload?: object): Promise<Response> {
    return this.request(new URL(path, API_ORIGIN), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
  }
}
