function legacyCopy(text: string): boolean {
  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) {
    return false;
  }

  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand when Clipboard API permission is denied or unavailable.
  }

  return legacyCopy(text);
}

interface CommandEventLike extends Event {
  command?: string;
  source?: Element | null;
}

export function initCopyCommandHandler(): () => void {
  const timers = new WeakMap<HTMLElement, number>();
  let lastAnnouncement = '';

  const reportCopyResult = (button: HTMLElement, ok: boolean) => {
    const prevTimer = timers.get(button);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
    }

    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');

    const tip =
      button.nextElementSibling instanceof HTMLElement ? button.nextElementSibling : null;

    let message = ok ? 'コピーしました' : 'コピーに失敗しました';
    if (message === lastAnnouncement) {
      message += '\u00A0';
    }
    lastAnnouncement = message;

    if (tip) {
      tip.textContent = '';
    }
    void button.offsetWidth;
    button.setAttribute(ok ? 'data-copied' : 'data-failed', '');

    if (tip) {
      window.requestAnimationFrame(() => {
        tip.textContent = message;
      });
    }

    const timer = window.setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      if (tip) {
        tip.textContent = '';
      }
      timers.delete(button);
    }, 2000);

    timers.set(button, timer);
  };

  const executeCopy = async (button: HTMLElement, target: HTMLElement) => {
    const text = target.matches('input, textarea')
      ? (target as HTMLInputElement | HTMLTextAreaElement).value
      : (target.textContent ?? '');
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    reportCopyResult(button, ok);
  };

  if ('CommandEvent' in window) {
    const onCommand = (event: Event) => {
      const cmdEvent = event as CommandEventLike;
      if (
        typeof cmdEvent.command === 'string' &&
        cmdEvent.command.startsWith('--copy') &&
        cmdEvent.source instanceof HTMLElement &&
        cmdEvent.target instanceof HTMLElement
      ) {
        void executeCopy(cmdEvent.source, cmdEvent.target);
      }
    };

    document.addEventListener('command', onCommand, true);
    return () => document.removeEventListener('command', onCommand, true);
  }

  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const button = event.target.closest('button[command^="--copy"]');
    if (!(button instanceof HTMLElement)) return;
    const targetId = button.getAttribute('commandfor');
    if (!targetId) return;
    const target = document.getElementById(targetId);
    if (target instanceof HTMLElement) {
      void executeCopy(button, target);
    }
  };

  document.addEventListener('click', onClick);
  return () => document.removeEventListener('click', onClick);
}
