import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InboxEntry } from './lineInbox';
import { startLineImportQueue, type LineImportReport } from './lineImportQueue';

const entry = (id: string): InboxEntry => ({ id, message: null });
const unavailable = { code: 'unavailable' };

function setup(linked = true, initiallyOnline = true) {
  let online = initiallyOnline;
  let listener: ((entries: InboxEntry[]) => void) | undefined;
  const jobs: Array<() => Promise<void>> = [];
  const unsubscribe = vi.fn(() => { listener = undefined; });
  const fetch = vi.fn<() => Promise<InboxEntry[]>>().mockResolvedValue([]);
  const importEntry = vi.fn<Parameters<typeof startLineImportQueue>[0]['importEntry']>().mockResolvedValue('imported');
  const publish = vi.fn<(report: LineImportReport) => void>();
  const imported = vi.fn();
  const subscribe = vi.fn((accept: (entries: InboxEntry[]) => void) => {
    listener = accept;
    return unsubscribe;
  });
  const queue = startLineImportQueue({
    linked, fetch, subscribe, importEntry, publish, imported, online: () => online,
    enqueue: (job) => void jobs.push(job),
  });
  return {
    queue, fetch, importEntry, publish, imported, subscribe, unsubscribe,
    accept: (...items: InboxEntry[]) => listener?.(items),
    setOnline: (value: boolean) => { online = value; },
    async drain() {
      while (jobs.length) await jobs.shift()!();
    },
  };
}

afterEach(() => vi.useRealTimers());

describe('LINE import scheduling', () => {
  it('waits offline and checks the server before starting or stopping an unlinked Inbox watch', async () => {
    const state = setup(false, false);
    await state.drain();
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.subscribe).not.toHaveBeenCalled();
    state.setOnline(true);
    state.fetch.mockResolvedValueOnce([entry('waiting')]);
    state.queue.refresh();
    await state.drain();
    expect(state.subscribe).toHaveBeenCalledOnce();
    expect(state.imported).toHaveBeenCalledWith(1);
    state.accept();
    await state.drain();
    expect(state.unsubscribe).toHaveBeenCalledOnce();
    state.queue.refresh();
    await state.drain();
    expect(state.fetch).toHaveBeenCalledTimes(2);
    expect(state.subscribe).toHaveBeenCalledOnce();
  });

  it('continues after a damaged entry and coalesces repeated snapshots into one active import', async () => {
    const state = setup();
    state.importEntry.mockResolvedValueOnce('conflict');
    const damaged = entry('broken');
    const healthy = entry('healthy');
    state.accept(damaged, healthy);
    state.accept(damaged, healthy);
    await state.drain();
    expect(state.importEntry.mock.calls.map(([item]) => item.id)).toEqual(['broken', 'healthy']);
    expect(state.imported).toHaveBeenCalledExactlyOnceWith(1);
    expect(state.publish).toHaveBeenLastCalledWith({ ids: ['broken'], issue: 'blocked' });
    state.accept(damaged);
    await state.drain();
    expect(state.importEntry).toHaveBeenCalledTimes(2);
  });

  it('checks again with backoff after an unavailable response and does not announce an unacknowledged import', async () => {
    vi.useFakeTimers();
    const state = setup();
    state.importEntry.mockRejectedValueOnce(unavailable).mockRejectedValueOnce(unavailable);
    state.fetch.mockResolvedValueOnce([entry('retry')]).mockResolvedValueOnce([]);
    state.accept(entry('retry'));
    await state.drain();
    expect(state.publish).toHaveBeenLastCalledWith({ ids: ['retry'], issue: 'retrying' });
    await vi.advanceTimersByTimeAsync(1_999);
    await state.drain();
    expect(state.fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await state.drain();
    expect(state.fetch).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(3_999);
    await state.drain();
    expect(state.fetch).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await state.drain();
    expect(state.fetch).toHaveBeenCalledTimes(2);
    expect(state.publish).toHaveBeenLastCalledWith({ ids: [], issue: null });
    expect(state.imported).not.toHaveBeenCalled();
  });

  it('drops stale results after lock or an account switch and closes the watch', async () => {
    const state = setup();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    state.importEntry.mockImplementationOnce(async (_item, isActive) => {
      await pending;
      expect(isActive()).toBe(false);
      return 'imported';
    });
    state.accept(entry('reading'));
    const running = state.drain();
    state.queue.stop();
    finish();
    await running;
    expect(state.unsubscribe).toHaveBeenCalledOnce();
    expect(state.imported).not.toHaveBeenCalled();
    state.queue.refresh();
    await state.drain();
    expect(state.fetch).not.toHaveBeenCalled();
  });
});
