import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { attachDialogLightDismissFallback } from '../lib/formValidation';

interface HelpDialogProps {
  open: boolean;
  onClose: () => void;
}

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const target = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`;
  return /Mac|iPhone|iPad|iPod/i.test(target);
}

export function HelpDialog({ open, onClose }: HelpDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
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
      onCloseRef.current();
    };

    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, []);

  const isMac = isMacPlatform();
  const modKey = isMac ? '⌘' : 'Ctrl';
  const altKey = isMac ? '⌥' : 'Alt';

  const shortcuts = [
    { keys: [modKey, 'S'], label: 'メモを暗号化・保存' },
    { keys: [modKey, 'E'], label: 'プレビュー / 編集を切り替え' },
    { keys: [modKey, 'K'], label: '検索欄へフォーカス' },
    { keys: [altKey, 'N'], label: '新規メモを作成' },
    { keys: ['Shift', '↑ / ↓'], label: 'エリア内でメモを並び替え' },
    { keys: ['Esc'], label: '検索をクリア / ダイアログを閉じる' },
    { keys: ['?', `${modKey} + /`], label: 'このヘルプを表示', separator: ' / ' },
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-header">
        <h1 id={titleId} className="dialog-title">
          操作・ショートカット
        </h1>
        <button
          type="button"
          className="btn btn-secondary btn-icon"
          onClick={() => dialogRef.current?.close()}
          aria-label="ヘルプを閉じる"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body">
        <section className="help-section" aria-label="キーボードショートカット">
          <h2 className="help-section-title">キーボードショートカット</h2>
          <dl className="help-shortcut-list">
            {shortcuts.map(({ keys, label, separator }) => (
              <div key={label} className="help-shortcut-row">
                <dt>{label}</dt>
                <dd>
                  {keys.map((k, idx) => (
                    <span key={k}>
                      {idx > 0 && <span className="help-key-sep">{separator ?? ' + '}</span>}
                      <kbd className="kbd-key">{k}</kbd>
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="help-section" aria-label="操作ガイド">
          <h2 className="help-section-title">操作ガイド</h2>
          <ul className="help-guide-list">
            <li>
              <strong>並び替え</strong>: メモを長押しドラッグ、または一覧上で{' '}
              <kbd className="kbd-key">Shift</kbd> + <kbd className="kbd-key">↑</kbd> /{' '}
              <kbd className="kbd-key">↓</kbd> でエリア内を移動できます。
            </li>
            <li>
              <strong>モバイル操作</strong>: 一覧のメモを左右にスワイプするとピン止め・削除、プレビュー画面を左右にスワイプすると前後のメモへ移動できます。
            </li>
            <li>
              <strong>暗号化の範囲</strong>: メモ本文は端末内で AES-256-GCM 暗号化して保存します。タイトル・タグは一覧検索のため平文で保存されます。
            </li>
          </ul>
        </section>
      </div>
    </dialog>
  );
}
