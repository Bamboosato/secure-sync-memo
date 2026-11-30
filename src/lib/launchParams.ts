const PENDING_LAUNCH_STORAGE_KEY = 'secure-sync-memo:pending-launch';
const LAUNCH_PARAM_KEYS = ['action', 'share_title', 'share_text', 'share_url'] as const;

export type PendingLaunchIntent =
  | { type: 'new' }
  | { type: 'share'; title: string; body: string };

export function parseLaunchIntentFromSearch(search: string): PendingLaunchIntent | null {
  const params = new URLSearchParams(search);
  const rawTitle = params.get('share_title') ?? '';
  const rawText = params.get('share_text') ?? '';
  const rawUrl = params.get('share_url') ?? '';

  const trimmedTitle = rawTitle.trim().slice(0, 500);
  const trimmedText = rawText.trim();
  const trimmedUrl = rawUrl.trim();

  if (trimmedTitle || trimmedText || trimmedUrl) {
    let body = '';
    if (trimmedText && trimmedUrl) {
      body = trimmedText.includes(trimmedUrl)
        ? trimmedText
        : `${trimmedText}\n\n${trimmedUrl}`;
    } else if (trimmedText) {
      body = trimmedText;
    } else if (trimmedUrl) {
      body = trimmedUrl;
    }

    return {
      type: 'share',
      title: trimmedTitle,
      body,
    };
  }

  if (params.get('action') === 'new') {
    return { type: 'new' };
  }

  return null;
}

export function buildCleanedLaunchUrl(loc: {
  pathname: string;
  search: string;
  hash: string;
}): string | null {
  const params = new URLSearchParams(loc.search);
  let removed = false;

  for (const key of LAUNCH_PARAM_KEYS) {
    if (params.has(key)) {
      params.delete(key);
      removed = true;
    }
  }

  if (!removed) {
    return null;
  }

  const nextQuery = params.toString();
  return `${loc.pathname}${nextQuery ? `?${nextQuery}` : ''}${loc.hash}`;
}

function isValidStoredIntent(value: unknown): value is PendingLaunchIntent {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.type === 'new') return true;
  if (
    candidate.type === 'share' &&
    typeof candidate.title === 'string' &&
    typeof candidate.body === 'string'
  ) {
    return true;
  }
  return false;
}

export function clearStoredLaunchIntent(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(PENDING_LAUNCH_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function captureLaunchIntentFromWindow(): PendingLaunchIntent | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const intentFromUrl = parseLaunchIntentFromSearch(window.location.search);
  const cleanedUrl = buildCleanedLaunchUrl(window.location);

  if (cleanedUrl) {
    try {
      window.history.replaceState(null, '', cleanedUrl);
    } catch {
      // Ignore history API errors.
    }
  }

  if (intentFromUrl) {
    try {
      window.sessionStorage.setItem(
        PENDING_LAUNCH_STORAGE_KEY,
        JSON.stringify(intentFromUrl),
      );
    } catch {
      // Ignore storage quota / privacy mode errors.
    }
    return intentFromUrl;
  }

  try {
    const raw = window.sessionStorage.getItem(PENDING_LAUNCH_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (isValidStoredIntent(parsed)) {
      return parsed;
    }
    window.sessionStorage.removeItem(PENDING_LAUNCH_STORAGE_KEY);
  } catch {
    clearStoredLaunchIntent();
  }

  return null;
}
