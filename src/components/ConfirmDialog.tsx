import { type ReactNode, useEffect, useId, useRef } from 'react';
import { attachDialogLightDismissFallback } from '../lib/formValidation';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  secondaryActionLabel?: string;
  secondaryActionTone?: 'danger' | 'danger-outline' | 'primary' | 'secondary';
  onSecondaryAction?: () => void;
  onConfirm: () => void;
  onClose: () => void;
}

const SECONDARY_TONE_CLASS_MAP = {
  danger: 'btn-danger',
  'danger-outline': 'btn-danger-outline',
  primary: 'btn-primary',
  secondary: 'btn-secondary',
} as const;

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = 'キャンセル',
  tone = 'danger',
  secondaryActionLabel,
  secondaryActionTone = 'secondary',
  onSecondaryAction,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const onConfirmRef = useRef(onConfirm);
  const onSecondaryActionRef = useRef(onSecondaryAction);
  const onCloseRef = useRef(onClose);

  onConfirmRef.current = onConfirm;
  onSecondaryActionRef.current = onSecondaryAction;
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    return attachDialogLightDismissFallback(dialog, true);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      const result = dialog.returnValue;
      dialog.returnValue = '';
      if (result === 'confirm') {
        onConfirmRef.current();
      } else if (result === 'secondary') {
        onSecondaryActionRef.current?.();
      }
      onCloseRef.current();
    };

    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-header">
        <h1 id={titleId} className="dialog-title">
          {title}
        </h1>
      </div>
      <div className="dialog-body">
        <p style={{ margin: 0, lineHeight: 1.6 }}>{message}</p>
      </div>
      <form
        method="dialog"
        className={secondaryActionLabel ? 'dialog-footer dialog-footer-triple' : 'dialog-footer'}
      >
        <button type="submit" value="cancel" className="btn btn-secondary" autoFocus>
          {cancelLabel}
        </button>
        {secondaryActionLabel && (
          <button
            type="submit"
            value="secondary"
            className={`btn ${SECONDARY_TONE_CLASS_MAP[secondaryActionTone]}`}
          >
            {secondaryActionLabel}
          </button>
        )}
        <button
          type="submit"
          value="confirm"
          className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
        >
          {confirmLabel}
        </button>
      </form>
    </dialog>
  );
}
