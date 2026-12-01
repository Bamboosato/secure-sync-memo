import type { InboxEntry, ImportResult } from './lineInbox';
import { computeTopSortOrder, type OrderableNote } from './noteOrdering';

type ImportOrderNote = OrderableNote & { isDeleted: boolean };

const MIN_RETRY_MS = 2_000;
const MAX_RETRY_MS = 60_000;
const TEMPORARY_FAILURES = new Set([
  'aborted', 'cancelled', 'deadline-exceeded', 'internal', 'resource-exhausted', 'unavailable', 'unknown',
]);

export interface LineImportReport {
  ids: string[] | null;
  issue: 'retrying' | 'blocked' | null;
}

interface QueueOptions {
  linked: boolean;
  fetch: () => Promise<InboxEntry[]>;
  subscribe: (accept: (entries: InboxEntry[]) => void, failed: (error: Error) => void) => () => void;
  getNotes: () => readonly ImportOrderNote[] | null;
  importEntry: (entry: InboxEntry, sortOrder: number, isActive: () => boolean) => Promise<ImportResult>;
  publish: (report: LineImportReport) => void;
  imported: (count: number) => void;
  enqueue: (run: () => Promise<void>) => void;
  online: () => boolean;
}

function temporary(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error &&
    typeof error.code === 'string' && TEMPORARY_FAILURES.has(error.code);
}

export function startLineImportQueue(options: QueueOptions) {
  let active = true;
  let scheduled = false;
  let needsFetch = !options.linked;
  let entries: InboxEntry[] | null = null;
  let unsubscribe: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = MIN_RETRY_MS;
  let retrying = false;
  let blockedRead = false;
  let readFailed = false;
  let waitingForNotes = false;
  let lastSortOrder: number | undefined;
  let revision = 0;
  const blocked = new Set<string>();
  const consumed = new Set<string>();
  const isActive = () => active && options.online();

  function publish() {
    if (!active) return;
    const remaining = entries?.filter(({ id }) => !consumed.has(id)) ?? null;
    options.publish({
      ids: remaining?.map(({ id }) => id) ?? null,
      issue: blockedRead || remaining?.some(({ id }) => blocked.has(id)) ? 'blocked' : retrying ? 'retrying' : null,
    });
  }

  function retry() {
    retrying = true;
    if (timer === undefined && isActive()) {
      timer = setTimeout(() => {
        timer = undefined;
        needsFetch = true;
        schedule();
      }, delay);
      delay = Math.min(delay * 2, MAX_RETRY_MS);
    }
    publish();
  }

  function watch() {
    if (unsubscribe || blockedRead || !active) return;
    const stop = options.subscribe(accept, (error) => {
      unsubscribe = undefined;
      if (!active) return;
      if (temporary(error)) {
        readFailed = true;
        retry();
      } else {
        blockedRead = true;
        publish();
      }
    });
    unsubscribe = stop;
  }

  function accept(next: InboxEntry[]) {
    if (!active) return;
    revision += 1;
    entries = next;
    const ids = new Set(next.map(({ id }) => id));
    for (const id of consumed) if (!ids.has(id)) consumed.delete(id);
    for (const id of blocked) if (!ids.has(id)) blocked.delete(id);
    if (!options.linked && next.length === 0) {
      unsubscribe?.();
      unsubscribe = undefined;
    } else {
      watch();
    }
    publish();
    schedule();
  }

  function schedule() {
    if (scheduled || blockedRead || !isActive() || timer !== undefined) return;
    scheduled = true;
    options.enqueue(drain);
  }

  async function drain() {
    let count = 0;
    let reschedule = false;
    try {
      if (!isActive() || blockedRead) return;
      if (needsFetch) {
        needsFetch = false;
        const before = revision;
        try {
          const latest = await options.fetch();
          if (!isActive()) return;
          readFailed = false;
          if (revision === before) accept(latest);
          if (options.linked) watch();
        } catch (error) {
          if (!active) return;
          if (temporary(error)) {
            readFailed = true;
            retry();
          } else {
            blockedRead = true;
            publish();
          }
          return;
        }
      }
      const startRevision = revision;
      let transientFailure = readFailed;
      waitingForNotes = false;
      for (const entry of entries ?? []) {
        if (!isActive() || blockedRead) break;
        if (consumed.has(entry.id) || blocked.has(entry.id)) continue;
        const notes = options.getNotes();
        if (!notes) {
          waitingForNotes = true;
          break;
        }
        const unpinned: OrderableNote[] = notes.filter((note) => !note.isPinned && !note.isDeleted);
        if (lastSortOrder !== undefined) {
          unpinned.push({ id: '', isPinned: false, sortOrder: lastSortOrder, updatedAt: null });
        }
        const sortOrder = computeTopSortOrder(unpinned);
        try {
          const result = await options.importEntry(entry, sortOrder, isActive);
          if (!active || result === 'stopped') return;
          if (result === 'conflict') blocked.add(entry.id);
          else consumed.add(entry.id);
          if (result === 'imported') {
            lastSortOrder = sortOrder;
            count += 1;
          }
        } catch (error) {
          if (!active) return;
          if (temporary(error)) {
            transientFailure = true;
          } else {
            blocked.add(entry.id);
          }
        }
      }
      if (transientFailure) retry();
      else {
        retrying = false;
        delay = MIN_RETRY_MS;
        publish();
      }
      reschedule = needsFetch || revision !== startRevision;
    } finally {
      scheduled = false;
      if (active && count > 0) options.imported(count);
      if (reschedule || needsFetch) schedule();
    }
  }

  if (options.linked) watch();
  else schedule();
  return {
    notesChanged() {
      if (waitingForNotes) schedule();
    },
    refresh() {
      if (!active || blockedRead) return;
      needsFetch = true;
      schedule();
    },
    stop() {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
      unsubscribe?.();
      entries = null;
      blocked.clear();
      consumed.clear();
    },
  };
}
