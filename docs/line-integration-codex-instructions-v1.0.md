# Secure Sync Memo — LINE連携 Codex実装指示書 v1.0

> LINE連携をPR-1〜PR-3で実装したときの指示書です。本人による連携への変更、連携フレーズの管理、現行の導入手順は [追加要件定義書](./line-integration-requirements-v0.4.md) と [詳細設計書](./line-integration-detailed-design-v0.4.md) を参照してください。

2026-12-01 / 対象: https://github.com/Bamboosato/secure-sync-memo

## 1. 目的・入力文書

共通LINE公式アカウントに本人が送信・転送したテキストを、UID別の暗号化Inboxを経由して通常メモへ自動保存する。初期は本人で検証し、招待した知人に拡大する。

以下の2文書を本指示書とともに参照すること（未配置ならユーザーから受領し、docs/ に配置する）。

- `line-integration-requirements-v0.4.md`（LINE-01〜15）
- `line-integration-detailed-design-v0.4.md`（T01〜26）

両文書の「送信取消の承認待ち」は解消済み。2026-12-01のユーザー合意により、編集済み・ゴミ箱内も含め完全削除する仕様を確定とする。文書の現行版表記と承認状態を必要箇所のみ更新し、履歴を維持する。各利用者への事前明示・同意は引き続き必要。

## 2. 作業規律

- AGENTS.mdおよび共通UIガイドラインを確認。mainの現状と設計時の差分を必要範囲で確認し、既確認の設計を再レビューしない。
- PR-1→PR-2→PR-3の順に独立ブランチで進める。各PRのレビュー・マージ後に次のPRを最新mainから開始。自動マージ、本番デプロイ、課金プラン変更は別途承認がない限り行わない。既存自動デプロイ設定があればPR作成前に影響を報告する。
- 個人・知人間利用の品質を前提とする。新規キュー基盤、管理画面、AI分類、画像等、一般公開、鍵ローテーションは対象外。既存の別件は報告のみ。
- 未完成機能はサーバー側でも無効化し、クライアントの表示フラグだけに依存しない。既存利用者のメモ機能を維持する。
- 技術検証は対象機能の成立可否を判断する最小ケースで行う。成立したら終了。不成立なら原因、代替案、影響、未検証事項を報告し、目的やセキュリティを変える回避策を独断で採用しない。
- 秘密情報、本文、実利用者ID、トークンをログ・テストfixture・Git・PR本文に含めない。テストは合成データで行う。

## 3. 共通の確定仕様

- 1 LINE ID : 1 Firebase UID。許可UIDのみ連携可能。公式アカウントは共通。1対1テキストとURLのみ。未連携・対象外・空白のみは保存しない（連携コマンドと取消処理は別扱い）。
- 最初の非空行をタイトル、後続を本文。1行のみは両方に設定。CRLF/CRをLFに正規化。タイトル最大500 UTF-16コード単位、サロゲート分断禁止、超過時は原文全体を本文に保持。タグLINE、非ピン止め先頭、作成日時は取り込み時。
- InboxはRSA-OAEP 2048/SHA-256 + AES-256-GCM、12byte IV、128bit tag、AAD UTF-8 JSON配列 [1,uid,id,keyId]。秘密鍵PKCS8は既存DEKで暗号化し、公開鍵SPKIのみサーバー暗号化に利用。DEK抽出不要。通常メモは既存 JSON {body} / encVersion=1。タイトル・タグは平文。
- idは設計§3のチャネル識別子とmessage.idのSHA-256 hex、noteIdはline_+id。区切り・エンコードを共通定義しテストベクトルで固定。webhookEventIdはイベント識別用。message.idは保存・取消の対象識別用。
- 受信上限100件/JST日/UID、連携開始3回/10分/送信元（設定可能）。Inboxと重複防止記録は原則TTLなし。短命の連携情報は期限を直接検証しTTLは掃除にのみ利用。
- 解除後も残Inboxを取り込む。新規受信は停止。送信取消は解除後も元UIDへ適用し、完全削除・再生成防止。LINE経由は全経路E2EEではないことを明示する。

## 4. PR-1 — 暗号化・変換・データモデル・Rules

推奨ブランチ: feat/line-integration-foundation

### 実装

1. `src/lib/lineMessage.ts`、`lineCrypto.ts` を新設。変換と暗号化をUIから独立させる。Node側暗号化とWeb Crypto側復号の相互運用fixtureを作成。誤鍵、AAD改変、破損、未知versionを拒否する。
2. `notes.ts` の暗号化ドキュメント生成を必要最小限で共通化する。既存saveNoteの動作・createdAt・タグ・並び順・オフライン保存を変更しない。LINE取込専用transaction用の生成処理を準備する。
3. 設計§3のlineConfig、lineInbox、lineReceipts、正逆binding、pairingControl、pairing、throttle、quota、routes等の型・パスを定義。暗号文・鍵文字列の不要なインデックスを除外する。短命link tokenハッシュの保存領域も定義する。
4. `firestore.rules` に本人readとサーバー専用領域の拒否を追加。予約IDのnote新規作成は通常create条件から除外し、Inbox存在→不存在、note不存在→存在、receipt不存在→importedの3遷移を同じcommitで検証。getAfter等の実際に利用可能な構文とアクセス回数制限をEmulatorで確認する。既存noteの通常操作を維持し、取消receiptのある予約IDの更新・再作成を拒否する。
5. Functions用の暗号化モジュール・テスト環境はPR-1で必要な最小範囲のみ準備し、Webhookを公開しない。

### テスト・完了条件

- T01、T02、T10、T23を自動化。T07/T09のRules部分も確認（既存note/receipt流用、部分commit、他UID、予約ID直接作成、取消後の保留書込）。正常3操作だけが成功すること。
- Node→Web Cryptoの相互運用と非抽出可能DEKでの秘密鍵保護が成立すること。T11の鍵復号部分を確認。
- npm test / typecheck / build、追加暗号テスト、Rules Emulatorが成功。未連携の既存機能に回帰がないこと（T15）。
- PR-1単独では利用者向け機能を有効化しない。PR-2へ進む前に暗号相互運用とRulesを合格させる。

## 5. PR-2 — Functions・公式連携・Webhook・取消

推奨ブランチ: feat/line-integration-backend

### 着手時の限定確認

LINE公式資料（設計付録B）でlink token発行、accountLink URL・nonce、返信トークンの有効性、レート制限、再配信、unsend、利用規約を実装に必要な範囲で確認する。Functions runtime・リージョン・Blaze前提・Secret Manager設定を確認。LINE内ブラウザでのGoogle認証は最小PoCで判定し、正常なら追加回避実装不要。実アカウントや課金設定が未提供ならモック/Emulatorで進め、実API検証を未実施と明記する。

### 実装

1. `functions/` に独立した依存・テスト構成を設ける。firebase.jsonの既存Hosting rewriteを維持。HTTPS Webhookは直接URL。チャネルシークレットとアクセストークンはSecret Manager、必要な関数にのみ付与。許可UIDと機能有効化をサーバー側で制御する。
2. WebhookはPOST、rawBodyのHMAC-SHA256署名を定数時間比較してからイベント処理。空eventsは正常応答。不正署名・対象外を拒否。各イベントを独立処理し、一時障害は非2xxで再配信を促す。永続化後に成功応答、返信はベストエフォート。応答後の未保証処理に依存しない。
3. 公式連携: 連携開始コマンド→短命link token→固定HTTPSアプリURL→Firebase認証/許可UID/ロック解除/同意→候補鍵登録→nonce→accountLink成功イベントで確定。トークンのハッシュとlineKeyを照合。nonceは256bit乱数Base64url、ハッシュ保存、一回限り、期限10分以内（元token期限も考慮）。正逆binding、config、nonce消費を同一transactionで確定。候補鍵を有効鍵と分離し既存鍵を再利用。pairingGenerationは準備開始時に固定し、保存・確定で一致確認。解除時に世代を増加。古い処理は再試行で世代を取り直さない。
4. 解除APIはFirebase本人認証のみで実行しDEK不要。正逆bindingとconfigを原子的に無効化、残Inbox・鍵・receiptを保持。明示破棄APIは本人認証と確認導線を前提とし、再配信抑止記録を原子的に保持する。
5. 受信時に正逆binding、許可UID、keyId、bindingId、linkedAtを確認。イベントtimestampがlinkedAt以下または不正なら拒否。公開鍵暗号化後、transaction内で再検証し、route/receipt/Inboxと日次上限を確認。Inbox・route・quotaを原子的に確定。重複はカウントしない。上限拒否は本文なしrouteを保持。未連携通常イベントは不要な書込をしない。
6. unsendは元routeのUIDとlineKeyを照合し、解除後も元UIDに適用。Inbox削除、予約IDのnote完全削除（編集済み・ゴミ箱含む）、cancelled receipt、route取消を原子的に確定。routeなしの先着取消は後続配送を抑止する記録を作成。再配信・取込競合・別UID再連携でも復活・誤配送なし。Admin SDKはRulesを迂回するためサーバー側で認可を検証する。
7. ログは本文なしの一般化したエラーと件数に限定。URL・nonce・tokenをアクセスログや分析へ漏らさない構成を確認する。

### テスト・完了条件

- T03、T04、T14、T16〜T22のバックエンド部分、T09の取消・再配信競合を自動化。2 UID・2鍵、同一LINE ID/UID競合、期限切れ、解除中の準備、遅延accountLink、未処理旧イベント、JST境界、上限、返信失敗を含む。
- T20の秘密管理・ログ検証。T24のブラウザPoCは実施可否と結果を記録。
- Functionsテスト、型チェック、Rules Emulator、既存npm test/typecheck/build成功。モック試験と実LINE試験を区別する。
- 本番のWebhook登録・課金変更・有効化は行わない。導入手順をdocs/に記載する。

## 6. PR-3 — 自動取り込み・設定UI・統合

推奨ブランチ: feat/line-integration-client

### 実装

1. `src/lib/lineInbox.ts`、`src/hooks/useLineInboxImport.ts`、`src/components/LineIntegrationSettings.tsx` を新設し、App.tsx/SettingsDialog.tsxへ必要範囲で統合。ロック画面に解除導線を追加。既存UIガイドラインに従いスマホ優先。
2. 認証・DEKが有効な場合のみ自動取込。起動/解除/リアルタイム受信/visible復帰/online復旧をトリガーとする。未連携履歴なしは監視なし。解除済みは残Inboxをサーバー確認し、空が確定したら監視終了（キャッシュだけで判断しない）。手動取込ボタンは不要。
3. 同一タブは単一実行キュー。受信日時・id順に復号、変換、通常形式で再暗号化。オンラインtransactionでInbox/receipt/noteを先にreadし、正常時のみnote作成・receipt作成・Inbox削除。既存noteがあれば上書きせずInbox保持。commit成功後のみ通知。失敗時は2〜60秒バックオフ、恒久エラーは無限再試行しない。破損項目で他の正常項目を止めない。
4. ロック/ログアウト/UID変更時に購読・タイマー・セッション世代を無効化し、新規処理と古いUI更新を停止。既に送信したcommitは取り消せない。秘密鍵を非抽出可能でimportし永続平文保存しない。
5. 既存選択メモ、下書き、手動保存モード、並び順を維持。通常notes購読で一覧反映。新規メモはcomputeTopSortOrderを利用し同値順序を確認する。取消時は対象の編集中下書き・復号表示・保留保存を破棄し、本文なし通知。再接続で削除を反映。オフラインキャッシュや外部コピーの即時消去は保証しない。
6. 設定画面: 未設定/連携待ち/連携済み/解除済み/障害、残件数・結果、解除・再連携・明示破棄。連携前に平文タイトル、LINE管理者・Webhookの平文アクセス可能性、送信取消で編集済みメモも完全削除されることを明示し同意を得る。連携URLをService Workerや永続ストレージに残さない。必要な場合のみ外部ブラウザ導線を追加。
7. LINE由来メモのMarkdownプレビューは外部画像等を自動取得しない。予約IDで識別し、タグ変更後も制限を維持。既存メモの表示仕様は変更しない。明示リンククリックは許容。

### テスト・完了条件

- T05〜T09、T11〜T15、T24〜T26の統合部分。2端末同時取込、通信切断、応答消失、ロック中受信、解除後残Inbox、編集中の取消、オフライン保留書込、手動保存モード、外部通信を確認。
- T01〜T26の実施結果を一覧化し、各PRの証跡を再利用する。変更していない項目の調査を繰り返さない。既存npm test/typecheck/build、Functionsテスト、Rules Emulator成功。
- 実LINE・iOS/PCの試験は利用者の環境で別途実施可能な手順を作成。未実施は合格扱いしない。本番公開は導入・実機確認後に別途判断。

## 7. 導入・実機確認（実装PRと区別）

運営者が共通LINE公式アカウントを準備しMessaging APIを有効化。Firebase Blaze、リージョン、予算通知（強制停止ではない）、Secret Manager、許可UIDを設定。FunctionsとRulesを検証環境へデプロイしWebhook URLを登録、署名検証・再配信を有効化、不要な自動応答との競合を確認。本人のみで送信→受信返信→ロック解除→自動保存→編集→送信取消を試験し、次に招待した別UIDとの分離を確認する。iOS PWAとPCで起動/復帰/オフライン復旧を確認。失敗時は新規受信を停止し既存メモと残Inboxを保持する。秘密値の提供はチャットやGitではなく管理コンソール等で行う。

## 8. 各PRの報告形式・終了条件

PR本文に目的、変更ファイル、対応LINE要件/T番号、実行コマンドと結果、既存機能への影響、未実施・不合格の区別、残課題、導入手順を記載する。仕様逸脱は理由・代替案・影響を記載し、重要な変更はユーザー判断を得る。

PRごとの完了条件を満たした時点で作業を終了しレビューを依頼する。次PRの実装を先取りしない。無関係な監査警告等は今回の変更に起因するかを区別し、既存別件は報告のみ。全体完了は3 PRのレビュー・マージ、T01〜26の必要な確認、導入・実機試験の完了を条件とする。

## 9. Codexへの開始指示

まず本書とv0.4の2文書、AGENTS.mdを読み、PR-1のみ着手してください。現行mainとの必要範囲の整合性を確認し、実装・自動テスト・PR作成まで進めてください。レビュー前のマージ、本番デプロイ、PR-2以降への着手は行わないでください。必要な外部設定が不足している場合は影響する試験だけを保留し、実施可能な作業を進めてください。
