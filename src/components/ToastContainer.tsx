import { type FocusEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
  action?: ToastAction;
  durationMs?: number;
}

interface ToastContainerProps {
  toasts: ToastItem[];
  suppressForModal: boolean;
  hasUpdateBanner: boolean;
  hasEditorActionBar?: boolean;
  onDismiss: (id: string) => void;
}

interface ToastCardProps {
  toast: ToastItem;
  paused: boolean;
  onAutoDismiss: (id: string) => void;
  onManualDismiss: (id: string) => void;
  registerItemRef: (id: string, el: HTMLDivElement | null) => void;
  registerCloseBtnRef: (id: string, el: HTMLButtonElement | null) => void;
}

type DocumentWithAriaNotify = Document & {
  ariaNotify?: (announcement: string, options?: { priority?: 'normal' | 'high' }) => void;
};

function ToastIcon({ tone }: { tone: ToastTone }) {
  if (tone === 'success') {
    return <CheckCircle2 size={16} aria-hidden="true" className="toast-icon" />;
  }
  if (tone === 'error') {
    return <AlertCircle size={16} aria-hidden="true" className="toast-icon" />;
  }
  return <Info size={16} aria-hidden="true" className="toast-icon" />;
}

function ToastCard({
  toast,
  paused,
  onAutoDismiss,
  onManualDismiss,
  registerItemRef,
  registerCloseBtnRef,
}: ToastCardProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const defaultDuration = toast.durationMs ?? (toast.action ? 5000 : 3000);
  const remainingRef = useRef(defaultDuration);
  const onAutoDismissRef = useRef(onAutoDismiss);
  onAutoDismissRef.current = onAutoDismiss;

  const isPaused = paused || isHovered || isFocused;

  useEffect(() => {
    if (isPaused) {
      return;
    }

    const startedAt = Date.now();
    const timer = window.setTimeout(() => {
      onAutoDismissRef.current(toast.id);
    }, Math.max(0, remainingRef.current));

    return () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - startedAt;
      remainingRef.current = Math.max(400, remainingRef.current - elapsed);
    };
  }, [isPaused, toast.id]);

  return (
    <div
      ref={(el) => registerItemRef(toast.id, el)}
      className={`toast-item toast-${toast.tone}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocusCapture={() => setIsFocused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsFocused(false);
        }
      }}
    >
      <div className="toast-main">
        <ToastIcon tone={toast.tone} />
        <span className="toast-message">{toast.message}</span>
      </div>

      <div className="toast-actions">
        {toast.action && (
          <button
            type="button"
            className="btn btn-secondary toast-action-btn"
            onClick={() => {
              toast.action?.onClick();
              onManualDismiss(toast.id);
            }}
          >
            {toast.action.label}
          </button>
        )}

        <button
          ref={(el) => registerCloseBtnRef(toast.id, el)}
          type="button"
          className="btn btn-secondary btn-icon toast-close-btn"
          onClick={() => onManualDismiss(toast.id)}
          aria-label="通知を閉じる"
          title="閉じる"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function ToastContainer({
  toasts,
  suppressForModal,
  hasUpdateBanner,
  hasEditorActionBar = false,
  onDismiss,
}: ToastContainerProps) {
  const regionRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const closeBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const priorFocusRef = useRef<HTMLElement | null>(null);
  const announcedIdsRef = useRef<Set<string>>(new Set());
  const liveTimerRef = useRef<number | null>(null);
  const [liveMessage, setLiveMessage] = useState('');

  const registerItemRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) {
      itemRefs.current.set(id, el);
    } else {
      itemRefs.current.delete(id);
    }
  }, []);

  const registerCloseBtnRef = useCallback((id: string, el: HTMLButtonElement | null) => {
    if (el) {
      closeBtnRefs.current.set(id, el);
    } else {
      closeBtnRefs.current.delete(id);
    }
  }, []);

  const shouldShow = toasts.length > 0 && !suppressForModal;

  useEffect(() => {
    const region = regionRef.current;
    if (!region) return;

    const supportsPopover =
      'showPopover' in region &&
      typeof region.showPopover === 'function' &&
      'hidePopover' in region &&
      typeof region.hidePopover === 'function';

    if (supportsPopover) {
      const isOpen = (() => {
        try {
          return region.matches(':popover-open');
        } catch {
          return false;
        }
      })();

      if (shouldShow && !isOpen) {
        try {
          region.showPopover();
        } catch {
          region.setAttribute('data-popover-open', 'true');
        }
      } else if (!shouldShow && isOpen) {
        try {
          region.hidePopover();
        } catch {
          region.removeAttribute('data-popover-open');
        }
      }
    } else if (shouldShow) {
      region.setAttribute('data-popover-open', 'true');
    } else {
      region.removeAttribute('data-popover-open');
    }
  }, [shouldShow]);

  useEffect(() => {
    const activeIds = new Set(toasts.map((t) => t.id));
    for (const id of announcedIdsRef.current) {
      if (!activeIds.has(id)) {
        announcedIdsRef.current.delete(id);
      }
    }

    if (suppressForModal || toasts.length === 0) {
      return;
    }

    const unannounced = toasts.filter((t) => !announcedIdsRef.current.has(t.id));
    if (unannounced.length === 0) {
      return;
    }

    const latest = unannounced[unannounced.length - 1]!;
    for (const item of unannounced) {
      announcedIdsRef.current.add(item.id);
    }

    const announcementText = latest.action
      ? `${latest.message}。操作可能です`
      : latest.message;

    const docWithNotify = document as DocumentWithAriaNotify;
    if (typeof docWithNotify.ariaNotify === 'function') {
      docWithNotify.ariaNotify(announcementText);
      return;
    }

    if (liveTimerRef.current !== null) {
      window.clearTimeout(liveTimerRef.current);
    }
    setLiveMessage('');
    liveTimerRef.current = window.setTimeout(() => {
      setLiveMessage(announcementText);
      liveTimerRef.current = null;
    }, 40);
  }, [toasts, suppressForModal]);

  useEffect(() => {
    return () => {
      if (liveTimerRef.current !== null) {
        window.clearTimeout(liveTimerRef.current);
      }
    };
  }, []);

  const handleRegionFocusCapture = (e: FocusEvent<HTMLDivElement>) => {
    const related = e.relatedTarget;
    if (related instanceof HTMLElement && !regionRef.current?.contains(related)) {
      priorFocusRef.current = related;
    }
  };

  const handleRegionBlurCapture = (e: FocusEvent<HTMLDivElement>) => {
    const related = e.relatedTarget;
    if (!regionRef.current?.contains(related as Node | null)) {
      priorFocusRef.current = null;
    }
  };

  const handleManualDismiss = useCallback(
    (id: string) => {
      const itemEl = itemRefs.current.get(id);
      const activeEl = document.activeElement;
      const hadFocusInside = Boolean(itemEl && activeEl && itemEl.contains(activeEl));

      if (hadFocusInside) {
        const idx = toasts.findIndex((t) => t.id === id);
        const nextToast =
          toasts[idx + 1] ?? (idx > 0 ? toasts[idx - 1] : undefined);
        if (nextToast) {
          closeBtnRefs.current.get(nextToast.id)?.focus();
        } else if (priorFocusRef.current?.isConnected) {
          priorFocusRef.current.focus();
          priorFocusRef.current = null;
        }
      }

      onDismiss(id);
    },
    [toasts, onDismiss],
  );

  return (
    <>
      {liveMessage && (
        <p className="visually-hidden">通知の読み上げ</p>
      )}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </div>

      <div
        ref={regionRef}
        className="toast-region"
        role="region"
        aria-label="通知"
        data-has-update-banner={hasUpdateBanner ? 'true' : undefined}
        data-has-editor-actionbar={hasEditorActionBar ? 'true' : undefined}
        onFocusCapture={handleRegionFocusCapture}
        onBlurCapture={handleRegionBlurCapture}
        {...({ popover: 'manual' } as Record<string, string>)}
      >
        {toasts.map((toast) => (
          <ToastCard
            key={toast.id}
            toast={toast}
            paused={suppressForModal}
            onAutoDismiss={onDismiss}
            onManualDismiss={handleManualDismiss}
            registerItemRef={registerItemRef}
            registerCloseBtnRef={registerCloseBtnRef}
          />
        ))}
      </div>
    </>
  );
}
