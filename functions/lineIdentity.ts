import { createHash } from 'node:crypto';

function hashLineIdentity(channelId: string, lineId: string): string {
  const parts = JSON.stringify([channelId, lineId]);
  return createHash('sha256').update(parts, 'utf8').digest('hex');
}

export function lineMessageId(channelId: string, messageId: string): string {
  return hashLineIdentity(channelId, messageId);
}

export function lineBindingKey(channelId: string, lineUserId: string): string {
  return hashLineIdentity(channelId, lineUserId);
}
