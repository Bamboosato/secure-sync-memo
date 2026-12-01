import { useEffect, useId, useRef, useState } from 'react';
import type { useLineInboxImport } from '../hooks/useLineInboxImport';
import {
  discardLineInbox, lineOfficialAccountUrl, prepareLineLink, unlinkLine, type LineLaunch,
} from '../lib/lineLink';

interface Props {
  uid: string;
  dek?: CryptoKey;
  isOnline: boolean;
  integration: ReturnType<typeof useLineInboxImport>;
  launch?: LineLaunch | null;
  onClearLaunch?: () => void;
  isSessionCurrent?: () => boolean;
}

const officialAccountUrl = lineOfficialAccountUrl(import.meta.env.VITE_LINE_OFFICIAL_ACCOUNT_URL);

const statusLabel = {
  loading: '連携状態を確認中',
  unset: '未設定',
  linked: '連携済み',
  unlinked: '解除済み',
  error: '連携状態を確認できません',
};

export function LineIntegrationSettings({
  uid, dek, isOnline, integration, launch, onClearLaunch, isSessionCurrent,
}: Props) {
  const titleId = useId();
  const active = useRef(false);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [consented, setConsented] = useState(false);
  const [confirmation, setConfirmation] = useState<'unlink' | 'discard' | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const { status, inboxIds, issue, lastCount } = integration;
  const awaitingConsent = Boolean(dek && launch?.token && status !== 'linked');
  const locked = !dek;
  const count = inboxIds?.length;
  const current = () => active.current && (isSessionCurrent?.() ?? true);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function action(run: () => Promise<void>, error: string) {
    if (running.current || !isOnline || !current()) return;
    running.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await run();
    } catch {
      if (current()) setMessage({ text: error, error: true });
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  }

  function finishLink() {
    if (!dek || !launch?.token || !consented) return;
    const token = launch.token;
    void action(async () => {
      const redirect = await prepareLineLink(uid, dek, token, current);
      if (redirect && current()) {
        onClearLaunch?.();
        window.location.assign(redirect);
      }
    }, '連携を続けられませんでした。期限切れや鍵の状態を確認するため、LINEで「連携開始」からやり直してください。');
  }

  function confirm() {
    if (confirmation === 'unlink') {
      setConfirmation(null);
      void action(async () => {
        await unlinkLine(uid);
        if (current()) setMessage({ text: 'LINEからの新規受信を停止しました。', error: false });
      }, 'LINE連携を解除できませんでした。通信とログイン状態を確認してください。');
    } else if (confirmation === 'discard' && inboxIds?.length) {
      setConfirmation(null);
      void action(async () => {
        const discarded = await discardLineInbox(uid, inboxIds, current);
        if (current()) setMessage({ text: `未取り込みのLINEメモを ${discarded} 件破棄しました。`, error: false });
      }, '未取り込み分の破棄を完了できませんでした。残件数を確認してください。');
    }
  }

  return (
    <section className="line-settings" aria-labelledby={titleId}>
      <h2 id={titleId}>LINE連携</h2>
      <p className="line-settings-status" role="status">{awaitingConsent ? '連携待ち' : statusLabel[status]}</p>
      {!locked && (
        <>
          {(status === 'linked' || status === 'unlinked') && (
            <p className="hint">
              {status === 'unlinked' && '新規受信は停止中です。'}
              {count === undefined ? '未取り込み件数を確認中' : `未取り込み ${count} 件`}
              {lastCount > 0 && `（直近の取り込み ${lastCount} 件）`}
            </p>
          )}
          {issue && (
            <p className="hint" role="status">
              {issue === 'retrying' ? '取り込みを再試行します。通信状態を確認してください。' :
                '一部の取り込みまたは取消の同期を完了できません。通信と鍵の状態を確認し、アプリを開き直してください。'}
            </p>
          )}
          {awaitingConsent ? (
            <>
              <ul className="line-consent">
                <li>LINE側の管理者・受信サーバーは送信内容を平文で扱えます。</li>
                <li>保存されたメモのタイトルとタグは暗号化されません。</li>
                <li>LINEで送信を取り消すと、編集済み・ゴミ箱内を含めて対応するメモが完全に削除されます。</li>
              </ul>
              <label className="line-consent-check">
                <input type="checkbox" checked={consented} onChange={(e) => setConsented(e.target.checked)} disabled={busy} />
                内容を確認し、LINE連携に同意する
              </label>
              <div className="line-settings-actions">
                <button type="button" className="btn btn-primary" onClick={finishLink}
                  disabled={!consented || busy || !isOnline || status === 'loading' || status === 'error'}>
                  {busy ? '連携を準備中…' : 'LINEの確認画面へ'}
                </button>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClearLaunch}>キャンセル</button>
              </div>
            </>
          ) : (
            (status === 'unset' || status === 'unlinked') && (
              <p className="hint">
                {launch && !launch.token && '連携リンクが無効です。'}
                {officialAccountUrl ? (
                  <a href={officialAccountUrl} target="_blank" rel="noopener noreferrer">LINE公式アカウント</a>
                ) : '案内されたLINE公式アカウント'}
                とのトークで「連携開始」と送信し、返信のリンクを開いてください。
              </p>
            )
          )}
        </>
      )}
      {!confirmation && (
        <div className="line-settings-actions">
          {(status === 'linked' || (locked && status === 'error')) && (
            <button type="button" className="btn btn-secondary" disabled={busy || !isOnline}
              onClick={() => setConfirmation('unlink')}>LINE連携を解除</button>
          )}
          {!locked && status === 'unlinked' && count !== undefined && count > 0 && (
            <button type="button" className="btn btn-danger-outline" disabled={busy || !isOnline}
              onClick={() => setConfirmation('discard')}>未取り込み分を破棄</button>
          )}
        </div>
      )}
      {confirmation && (
        <div className="line-settings-confirm">
          <p>
            {confirmation === 'unlink' ? 'LINEからの新規受信を停止します。保存済みメモと未取り込み分は残ります。' :
              `未取り込みのLINEメモ ${count ?? 0} 件を破棄します。この操作は取り消せません。`}
          </p>
          <div className="line-settings-actions">
            <button type="button" className="btn btn-danger-outline"
              disabled={!isOnline || busy || (confirmation === 'discard' && !count)} onClick={confirm}>
              {confirmation === 'unlink' ? '解除する' : '破棄する'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmation(null)}>戻る</button>
          </div>
        </div>
      )}
      {message && <p className="hint" role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    </section>
  );
}
