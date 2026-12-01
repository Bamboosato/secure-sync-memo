# Secure Sync Memo — LINE連携 画面・処理詳細設計書

版 0.4（実装照合の追補） / 2026-12-01
対応文書は [LINE連携の追加要件定義書](./line-integration-requirements-v0.4.md)。

## 1. 現行実装
- `src/lib/notes.ts` は `updatedAt` 降順で購読する。通常保存はタイトル500・タグ20件（各64以内）に整形して `setDoc` する。通常保存とLINE取り込みは、本文JSONの暗号化とメモ文書の生成処理を共用する。
- `src/lib/crypto.ts` は通常メモとLINE秘密鍵の暗号化にAES-GCMを使う。パスフレーズ変更は `src/lib/userKey.ts` で既存DEKを再ラップする。LINE用のRSA秘密鍵はPKCS8をBase64化したうえで既存DEKで暗号化する。
- `src/App.tsx` が認証・ロックの状態に応じて購読を管理し、`useLineInboxImport` がLINE取り込みと取消監視を担当する。
- `firestore.rules` は通常メモの検証と本人アクセスを維持し、LINE予約IDの作成・更新、Inboxの削除、取り込み記録の作成に専用条件を適用する。
- `firebase.json` はFunctionsのコードベース `line-integration` とNode.js 22、HostingのSPA rewrite、`/line-link` のレスポンスヘッダーを定義する。LINEには `lineWebhook` のHTTPS URLを登録する。

## 2. 構成
```mermaid
flowchart TD
 A[利用者A/Bの個人LINE] --> L[共通LINE公式アカウント]
 L --> W[HTTPS Webhook: Cloud Functions]
 W --> B[LINE IDからUIDを解決]
 B --> I[UID別 Firestore 暗号化Inbox]
 I --> C[ロック解除済みPWA: 自動取り込み]
 C --> N[既存notes: AES-GCM本文]
 C --> R[取込済み記録]
 C --> S[設定・状態表示]
```
Webhookはチャネルシークレットで署名を検証し、チャネルアクセストークンでLINEに返信する。受信本文の暗号化には利用者の公開鍵を使い、既存DEKと平文の秘密鍵はブラウザ内で扱う。Admin SDKによる処理は対象プロジェクト内で行う。チャネルシークレット、アクセストークン、連携フレーズはSecret Managerに置き、`lineWebhook` にだけ付与する。

## 3. データモデル
既存 /users/{uid} と /users/{uid}/notes/{noteId} のフィールドは変更しない。追加領域:

| パス | フィールド（主要） | アクセス |
|---|---|---|
| users/{uid}/lineConfig/current | status, keyId, publicKeySpki, privateKeyIv, privateKeyCiphertext, updatedAt | 本人読取、設定APIのみ書込 |
| users/{uid}/lineInbox/{id} | version, keyId, wrappedKey, iv, ciphertext, receivedAt | 本人読取、取込時のみ条件付き削除、作成はサーバー |
| users/{uid}/lineReceipts/{id} | `imported` は `completedAt`、`cancelled` は `cancelledAt` と取込済みの場合の `completedAt` | 本人読取、取込時のみ条件付き作成、取消はサーバー |
| lineBindings/{lineKey} | uid, keyId, bindingId, status, linkedAt | サーバーのみ |
| lineUidBindings/{uid} | lineKey, keyId, bindingId, status, linkedAt | サーバーのみ |
| linePairingControl/{uid} | pairingGeneration（単調増加、解除後も保持）、invalidatedAt（解除時刻） | サーバーのみ |
| linePairing/{nonceHash} | uid, lineKey, pairingGeneration, lineBindingId, keyId, candidatePublicKeySpki, candidatePrivateKeyIv, candidatePrivateKeyCiphertext, expiresAt。対応する送信元からの確定・失敗、競合拒否の処理時に削除 | サーバーのみ |
| lineLinkTokens/{tokenHash} | lineKey, issuedAt, expiresAt, preparation（準備後のみ。uid, pairingGeneration, lineBindingId, submitted） | サーバーのみ |
| lineLinkThrottle/{lineKey} | windowStart, count, expiresAt | サーバーのみ |
| lineQuota/{uid}/days/{jstDate} | count | サーバーのみ |
| lineMessageRoutes/{id} | uid, lineKey, bindingId, state。取消先着時は `lineKey` と `state=cancelled` | サーバーのみ |

id = SHA-256(UTF-8(JSON.stringify([channelId, message.id]))) の小文字hex。noteId = line_ + id。イベントIDではなくメッセージIDを採用し取消と再配信を同一キーで扱う。receiptは本文を含めず、初期は期限なしで保持（削除済みメモの再生成防止）。Inboxは取込成功・取消・明示破棄まで保持し自動TTLは設定しない。暗号文・鍵文字列は不要なインデックスを除外する。

## 4. 鍵と紐付け（LINE公式アカウント連携API）
- lineKey = SHA-256(JSON.stringify([channelId,lineUserId])) のhex。bindingIdは連携ごとの乱数ID。正逆インデックスを同一トランザクションで管理し、双方の一意性を保証する。公式アカウントと開始手順は管理者から個別に案内する。
- 公式アカウントに管理者から案内された連携フレーズを送信すると、署名検証済み1対1イベントのuserIdに対してLINEのlink token発行APIを呼び、固定のアプリHTTPS URLを返信する。フレーズはSecret Managerの `LINE_LINK_COMMAND` に登録し、前後の空白を除いたメッセージ全体で照合する。値が空白だけの場合はフレーズによる連携開始を受け付けず、受信や取消は有効な設定に従って処理する。短命で一回限りのトークンはURLフラグメントで渡し、アプリ起動時に履歴から除去してメモリで扱う。
- 連携準備APIはFirebaseの認証情報でGoogleログインを確認する。アプリ側はロック解除と明示同意を求める。RSA-OAEP 2048bit/SHA-256鍵をブラウザで生成し、SPKI公開鍵と既存DEKで暗号化したPKCS8秘密鍵を認証済みAPIへ渡す。既存鍵は再利用し、未取り込みデータがある鍵を上書きしない。候補鍵はnonce単位のpairingにのみ保存し、有効configに書き込まない。
- サーバーは暗号学的乱数256bitのnonceを生成し、ハッシュ、UID、keyId、期限（初期10分）、未使用状態を保存する。LINEの accountLink URLへ linkToken と nonce を渡す。link token発行時にそのハッシュ・lineKey・発行時刻を短命のサーバー専用レコードに保持し、準備時に照合する。生トークンは保存しない。pairingのlineKeyは必須とし、accountLinkのsource.userIdと照合する。nonceを認証情報やUIDそのものにしない。
- 認証済み連携準備開始時にlinePairingControlの世代を取得し、候補鍵生成等の前に固定する。pairing保存のトランザクションで世代の一致を検証し記録する。解除は同じcontrolを読み世代を増加させる。古い処理はトランザクション再試行でも世代を取り直さない。accountLink確定時もcontrolとpairingの世代一致を検証する。解除後の新規明示開始のみ新世代を取得できる。
- LINE ID側の世代は正引きbindingの `bindingId`（初回連携前は `null`）とし、準備開始時にUID側の世代とともに固定する。解除後も正引きに直前の `bindingId` を保持するため、途中で連携・解除が成立したLINE IDに対する旧世代の準備は、開始元UIDを問わず候補鍵登録時とaccountLink確定時に拒否できる。
- accountLinkイベントの成功結果、nonce、期限、未使用、認証済みUIDの連携準備を検証。正逆bindingとconfigをトランザクションで確認し、双方が未連携の場合のみ確定、nonce消費。config・正逆binding・nonceを同一commitで更新し、linkedAtはサーバー確定時刻とする。既存configのkeyIdが候補と異なる場合は拒否し再開始を案内する。競合で敗れた候補・期限切れ候補は破棄し（期限切れ文書はTTLで後日削除、認可は期限の直接判定）、有効鍵は変更しない。既存の異なる紐付けは拒否し、同一イベント再配信は冪等。失敗イベントでは連携しない。未確定の鍵設定を有効化しない。設定画面は状態購読で結果を表示。
- 解除はFirebase本人認証のみ（DEK不要）のAPIで正逆bindingとconfig.statusを同時無効化。同一commitでpairingGenerationを増加し未確定pairingを論理的に無効化し、遅延accountLinkによる再有効化を防止する。既存鍵・Inbox・receiptは維持し、残Inboxの自動取込を継続する。再連携は公式フローを再実行し新bindingIdを発行。旧メッセージはroute記録およびlinkedAtによる発生日時判定で新UIDへ配送しない。鍵削除・ローテーションは対象外。
- 復号不能時は既存リカバリーキーでDEK復旧を案内し、Inboxを勝手に削除しない。link tokenは10分・一回限り、nonceは10〜255文字（256bit乱数のBase64urlを採用）は2026-12-01の公式資料と整合。友だち追加が連携前提であり、期限切れ・使用済みtokenではWebhookが届かないため画面で期限切れ再開始を案内する。LINE連携完了時は解除方法を通知する。

- LINE内ブラウザでGoogle認証が失敗する場合は、LINE側のメニューから元の返信リンクを外部ブラウザで開く。アプリは専用引き継ぎ画面を持たない。期限切れ時はLINEで連携を始め直す。
- ロック画面に認証済み利用者向けの連携解除操作がある。連携解除後の残Inboxは、同じ利用者が次にオンラインでロックを解除したときに取り込む。

## 5. Webhook処理（LINE-03/04/08/09/12）
- POSTのみ。rawBodyに対するHMAC-SHA256をチャネルシークレットで計算し、X-Line-Signatureを定数時間比較。JSONパース前に検証。不正署名は拒否。空eventsの検証要求は成功応答。
- 各イベントを独立処理する。アクティブな1対1のテキストで、送信元と日時が有効な場合に判定する。連携フレーズは送信元ごとに10分間3回を初期上限とし、短命カウンタで発行頻度を制御する。通常テキストは有効な正逆bindingとconfigが一致する場合に受信する。未連携の通常テキストはFirestoreへ書き込まず終了する。`accountLink` と送信取消は別経路で処理する。ログは一般化した処理結果に限る。
- メッセージ全体をUTF-8で暗号化。ランダムAES-256鍵、12byte IV、AES-GCM 128bit tag、RSA-OAEP SHA-256でAES鍵をラップ。Base64標準形式。AADはUTF-8 JSON配列 [1,uid,id,keyId]（両側で同一シリアライズ）。ciphertextは暗号文とtagを連結。version=1。
- イベントtimestampがlinkedAt以下、欠落または不正なら拒否する（同一ミリ秒も安全側で拒否）。トランザクションで正逆bindingのUID・bindingId・keyId・有効性とtimestamp > linkedAtを再確認し、route/receipt/Inboxの存在を確認。routeが既存なら新UIDへの配送を含め再作成しない。未存在時のみUID別日次カウンタ（初期100件/JST日、Asia/Tokyoの受信処理日で算出）を確認し、Inbox・route・カウンタ更新を原子的に確定。上限超過は拒否をrouteに記録し、保存されない旨を返信する。暗号化はトランザクション外で行う。永続化後に受信返信を試行し、失敗は保存に影響させない。
- 複数イベント中に一時障害があれば非2xxで再配信を促す。再配信をLINE側で有効化。永続化済みイベントは冪等処理。同じ送信元・元の連携世代で受信済みの場合は可能な範囲で受信済み返信を試みる。返信トークン失効・再利用失敗は許容。返信はベストエフォート。
- unsend: 同じidを算出し、routeの元UIDとlineKeyを照合してトランザクションでInbox削除とcancelled receipt作成（未取り込みの場合）。route未存在なら現在のbindingに依存せずグローバル取消routeを作り後続配送を抑止。解除後も元UIDに対して処理する。既にimportedなら対応する予約IDのメモを完全削除し、receipt.state=cancelled、cancelledAt=serverTimestamp、routeの取消状態を同一transactionで確定する。編集済み・ゴミ箱内も対象。元UIDと元lineKeyの照合を必須とする。メモが既にない場合も取消記録を保持。取消通知には本文を含めない。2026-12-01に確定。編集済み・ゴミ箱内の削除を含め、連携前に各利用者へ明示し同意を得る。取消が先着しても後続受信を抑止。routeは本文を持たず初期は期限なし。未連携・旧世代イベントはlinkedAt判定で拒否し、原則routeを書かない。上限超過等の有効連携中の拒否は本文なしのrouteを保持する。route未存在の取消は現在のbindingに依存せず取消routeを作成する（取消先着を確実に抑止するための例外）。

## 6. 自動取り込み（LINE-05/06/07/08/11）
- `useLineInboxImport` は認証済みのUIDとDEKがあり、連携中または連携履歴がある場合に動作する。連携中はInboxを購読し、連携解除後は起動・ロック解除・復帰・通信復旧で残Inboxをサーバーで確認する。残件がある間に購読し、サーバーで空を確認したら購読を終了する。単一実行キューで同一タブ内の並行処理を抑止し、オフライン時は待機する。
- Inboxを受信日時順（同値はid順）に処理。秘密鍵をDEKで復号し、RSA秘密鍵を非抽出可能でimport。AES鍵を復号しAAD付きGCM復号。破損・未知version・keyId不一致は保持し、他の正常項目は続行。
- CRLF/CRをLFに正規化。最初の非空行をtrimしてタイトルとする。後続行の改行・空白は維持。1行のみ（後続が空白のみを含む）は原文を本文に保持。500 UTF-16コード単位を超えるタイトルはサロゲートペアを分断せず切り詰め、原文全体を本文に保持。URLも同じ。空白のみはWebhookで除外。
- 通常メモの暗号化形式 JSON {body}、encVersion=1、tags=['LINE']、isPinned=false、isDeleted=false。createdAt/updatedAtはサーバーの取り込み時刻。順序を決める前にサーバーから通常メモの一覧が届くまで待ち、`computeTopSortOrder` で非ピン止めの先頭に追加する。同じ順序値の場合は更新日時とIDで順序を決める。
- 暗号化済みnoteを用意してオンラインFirestore transactionを開始。Inbox、receipt、対象noteを全て先にread。Inboxがない、receiptがある場合は新規作成しない。noteが既に存在する場合は想定外衝突としてエラーを記録しInboxを保持し、上書きしない。正常時はnote作成、receipt(imported)作成、Inbox削除を同一commit。通常saveNoteのsetDocを直接呼ばない。
- commit成功後のみ成功通知。失敗はInbox保持、指数バックオフ（2秒〜60秒）で再試行。権限・復号エラーは無限再試行せず設定状態変更/再起動で再確認。ロック/ログアウト/UID変更で購読解除、タイマー取消、世代トークンを無効化し新規処理を止める。送信済みcommitは取消不能だが暗号文のみ。古いセッションからUI更新しない。
- 既存選択メモ・下書き・編集状態を変更しない。通常notes購読で一覧反映。手動保存設定と独立。

## 7. Security Rules
既存default deny、本人限定、通常notes検証を維持する。lineConfigは本人readのみ。Inboxは本人read、create/update拒否。receiptは本人read、update/delete拒否。サーバー専用領域は全クライアント拒否。

LINE予約ID `line_` + 64桁hex のnote新規作成、対応receipt新規作成、Inbox削除の各許可条件に共通の状態遷移検証を適用する。通常notesの新規作成許可から予約IDを除外する（RulesのOR評価による迂回を防ぐ）。

| 対象 | commit前 | commit後 |
|---|---|---|
| Inbox/{id} | 存在 | 不存在 |
| notes/line_{id} | 不存在 | 存在し既存note形式に適合 |
| lineReceipts/{id} | 不存在 | imported状態で存在 |

exists/getとgetAfterによる事前・事後検証を用いる。不存在判定はRulesで利用可能な構文をEmulatorで確認する（未確認のexistsAfter関数を前提にしない）。ID対応、本人UID、receiptの許可フィールド・型・時刻を検証する。既存メモの編集・削除は従来どおり。ただしLINE予約IDの更新は取消receiptがないことを条件にし、取消済みメモの新規作成・復活を拒否する。取消検知後は該当編集中の下書き・復号表示・保留保存を破棄し通知する。オフラインキャッシュや既に外部へコピーされた内容の即時消去は保証できない。再接続時に同期して表示を除去する。暗号文の意味的正しさはクライアント責務。Admin SDKの取消・設定・明示破棄はサーバーで認可・整合性を保証する。明示破棄は再配信抑止記録も原子的に保持する。Rulesのアクセス回数上限をEmulatorで検証する。

## 8. 画面設計
SettingsDialogに「LINE連携」セクションを表示する。スマホでは縦に配置する。ロック画面では連携状態と解除操作を扱う。
| 状態 | 表示・操作 |
|---|---|
| 未設定 | 状態を表示。公式アカウントと開始手順は管理者が個別に案内 |
| 連携待ち | タイトルとタグの平文保存、タイトルに機密情報を含めない旨、管理者・Webhookの平文アクセス、送信取消の影響を表示。明示同意後にLINEの公式連携画面へ進む |
| 連携済み | 連携状態、未取込件数、最終取込結果、解除 |
| 解除済み | 新規受信停止、残Inbox件数、未取込分の破棄（要確認）。再連携はLINEから届く返信リンクで開始 |
| 障害 | 一般化したエラーと対処案。本文・鍵を表示しない |
ロック中は解除操作のみ可能とし、鍵を要求しない。本人が読める取消receiptを購読し、対象メモを表示から除く。初回同期済みの利用中に届いた取消と、初回同期で編集中の対象を検知した場合に本文なしで通知する。連携前に送信取消で編集済み・ゴミ箱内のメモも完全削除されることを明示し、同意を得る。取り込みボタンは設けない。成功トーストは件数をまとめる。失敗は連続トーストを抑制。LINE返信は「メモを受信しました。アプリのロック解除後に自動保存されます。」

通常メモとLINEメモは共通の `MarkdownPreview` を使う。画像や生のHTMLを外部コンテンツとして読み込まず、明示的にクリックしたリンクを開く。

## 9. 実装単位
- `functions/` はWebhook、連携開始・準備・解除・破棄のCallable、暗号化、Firestoreトランザクション、テストを持つ。フロントエンドと依存を分けている。
- `src/lib/lineLink.ts` は返信リンクの受け取りと連携APIの呼び出し、`lineCrypto.ts`、`lineMessage.ts`、`lineInbox.ts` と `useLineInboxImport` はクライアント側の取り込みを担当する。
- `src/components/LineIntegrationSettings.tsx` は同意と連携状態・解除・破棄の操作を提供する。`notes.ts` は通常メモとLINE取り込みの暗号化文書生成を共用する。
- PR1: 変換・暗号相互運用・データ/Rules、PR2: Webhook・公式紐付け・利用者別ルーティング、PR3: 自動取込・設定UI・統合。各PRは既存機能を壊さず、未完成機能は無効状態。

## 10. テスト・受入基準
| ID | 観点 | 期待結果 |
|---|---|---|
| T01 | 複数行、空行、CRLF、1行、URL、絵文字、500境界 | 変換仕様通り、原文欠落なし |
| T02 | Node暗号化→Web Crypto復号、鍵誤り、AAD/暗号文改変 | 正常復号、不正は拒否 |
| T03 | 署名不正、他LINE ID、グループ、対象外 | Inbox作成なし |
| T04 | link token/nonce期限・再使用・別UID・失敗イベント | 不正紐付けなし |
| T05 | 未起動/ロック中送信→解除 | 操作なしで通常メモ化 |
| T06 | 解除中送信、復帰、通信復旧 | 自動反映 |
| T07 | 同一イベント再配信、2端末同時取込 | 1件のみ、既存編集上書きなし |
| T08 | commit失敗、応答消失、再起動 | Inbox保持または原子的完了、欠落なし |
| T09 | メモ削除後の再配信、取消先着・取込競合 | 再生成なし、取消時は編集済み含め完全削除・通知、保留保存で復活しない |
| T10 | 他UID、未認証、直接Inbox作成、単独削除 | Rules拒否 |
| T11 | パスフレーズ変更・リカバリー・別端末 | 同じDEKで連携鍵復号 |
| T12 | ロック・ログアウト・アカウント切替中 | 新規処理停止、旧UI更新なし |
| T13 | 下書き編集中、手動保存モード、並び替え | 下書き維持、LINEメモ自動保存 |
| T14 | 連携解除・再連携・返信失敗 | 新規受信停止、既存データ維持 |
| T15 | 未連携・既存PWA・オフライン・検索・編集 | 回帰なし |
| T16 | 2利用者の同時受信・別鍵・別UID | 各自のInboxとメモにのみ保存、相互復号不可 |
| T17 | 同一LINE ID/UIDの競合・解除後再連携 | 一対一維持、旧イベントの新UID配送なし |
| T18 | Googleログイン・日次上限・再配信 | UIDの事前登録なしで連携、未認証・Google以外のログインでの準備拒否、上限超過分の受信拒否、重複カウントの抑止 |
| T19 | 解除後の取消・取消先着 | 元UIDのみ処理、別UIDへの配送なし、取消通知 |
| T20 | 連携URL・ログ・キャッシュ | トークンやnonce、本文を永続ログ・キャッシュに残さない。チャネルアクセストークン・シークレットがクライアント/Gitにない |
| T21 | 未処理旧イベントの再連携後到着、日時境界、解除競合 | 新UIDへ配送なし、同一ミリ秒・不正日時拒否 |
| T22 | 同時連携、候補鍵競合、期限切れ、途中離脱 | 有効鍵不変、正逆bindingと鍵が原子的に確定。準備中解除や、別UIDの解除後に初めて届く旧世代のaccountLinkは、UID・LINE ID側の世代照合で拒否 |
| T23 | 部分commit、既存note/receipt流用、予約ID直接作成 | Rules拒否、正常3操作のみ成功 |
| T24 | LINE内・外部ブラウザの認証 | 連携完了または安全な再開始、トークン非残留 |
| T25 | ロック中の連携解除 | DEKなしで新規受信停止、残Inbox保持・解除後自動取込・空確認後監視終了 |
| T26 | URL・外部画像記法を含むLINEメモ | 自動外部通信なし、明示リンク操作は可能 |

T18ではJST日付境界、連携開始頻度制限も確認する。T14では返信失敗後の再配信を確認する。

受入では、通常メモの型チェック・ビルド・自動試験に加えて、LINE Functions、Firestore Rules、実LINEからiOS PWA・PCへの取り込みを確認する。

### PR-3時点の確認結果

PR-1・PR-2の試験結果を再利用し、PR-3の差分をクライアント試験とローカルEmulatorで確認した。画面操作はWindowsのChromeでモバイル幅とPC幅を使用し、Auth、Firestore、Functionsをローカルで動かして合成データを使用した。実LINEのチャネルとiOS PWA・PCでの受入は次節の手順で行う。

| ID | 確認結果 |
|---|---|
| T01 | 自動試験で合格。改行、空行、URL、絵文字、500コード単位を確認 |
| T02 | 自動試験で合格。NodeとWeb Cryptoの相互運用、誤鍵・改変・未知バージョンの拒否を確認 |
| T03 | PR-2モック・Emulatorで合格。署名不正、対象外、未連携の拒否を確認 |
| T04 | PR-2 Emulatorで合格。期限、再使用、別UID、失敗イベントを確認 |
| T05 | ローカル確認でロック中のInbox保持と解除後の自動取り込みを確認。実LINEでの未起動時受信は未実施 |
| T06 | 開いているブラウザの通信復旧と自動取り込みを確認。iOS PWAのバックグラウンド復帰は未実施 |
| T07 | Emulatorの2クライアントで同じInboxを競合させ、通常メモとreceipt各1件を確認 |
| T08 | キュー試験で通信失敗・応答消失後のバックオフと通知の抑止を確認。Emulatorで原子的な保存を確認 |
| T09 | PR-1/2 Emulatorで取消競合・保留書込・再配送を確認。PR-3のブラウザで編集中およびオフライン保存待ちの取消、本文なし通知、再接続後の復活なしを確認 |
| T10 | Rules Emulatorで他UID・未認証・直接書き込みを拒否 |
| T11 | 自動試験でリカバリーとパスフレーズ再ラップから復元したDEKでLINE Inboxを復号。別実機の受入は未実施 |
| T12 | キューの停止後は結果通知を破棄。ロック中の取り込み停止をブラウザで確認。実機でのアカウント切替は未実施 |
| T13 | ブラウザで手動保存中の下書き保持とLINE自動保存を確認。初回のサーバー側notes応答を遅らせ、確認後に非ピン止めの先頭へ取り込むことをキュー試験で確認。既存の並べ替えと同順位は自動試験を再利用 |
| T14 | PR-2の解除・再連携・返信失敗の結果を再利用。PR-3で解除後の残Inbox取り込みと破棄を確認 |
| T15 | 既存自動試験、型チェック、PWAビルドを確認。Chromeで通常の手動保存と検索を確認。iOS PWAの実機回帰は未実施 |
| T16 | PR-2 Emulatorの2 UID・2鍵の分離試験を再利用 |
| T17 | PR-2 Emulatorの一対一連携、遅延コールバック、旧イベントの拒否を再利用 |
| T18 | PR-2 Emulatorの日次上限、JST境界、トークン発行間隔、再配信の試験を再利用 |
| T19 | PR-2 Emulatorの元UIDへの取消・先着取消を再利用。PR-3で本文なし通知を確認 |
| T20 | PR-2のシークレット割り当て・ログ試験を再利用。ブラウザで短命トークンのURL除去とWeb Storage非残留を確認。稼働環境のアクセスログは未確認 |
| T21 | PR-2 Emulatorの遅延イベント、日時境界と解除競合を再利用 |
| T22 | PR-2 Emulatorの候補鍵競合・世代失効・期限の試験を再利用 |
| T23 | Rules Emulatorで3操作の原子性、部分コミットの拒否、既存文書の流用防止を確認 |
| T24 | ブラウザでリンク入口、ロック解除後の同意、フラグメント除去を確認。実LINE内・外部ブラウザのGoogle認証は未実施 |
| T25 | ロック中に本人認証で解除し、ロック解除後の残Inbox処理を確認。空確認後の監視停止はキュー試験で確認 |
| T26 | ブラウザの外部通信監視とプレビューの自動試験で、画像・HTMLによる自動取得なし、明示リンク表示を確認 |

### PR-3以降の確認結果

- [PR #19](https://github.com/Bamboosato/secure-sync-memo/pull/19) の本番反映後、運営者が実LINEで連携・受信返信、iOS PWAとPCでの同時取り込み、編集済みメモの送信取消を確認した（T05、T07、T09）。復帰、下書きと手動保存、オフライン保存中の取消、ロック中の連携解除と残Inboxの取り込みは「おおむね良好」と報告された。LINE内・外部ブラウザそれぞれでの認証経路と、別の利用者への配送分離の実機結果は未確認。
- [PR #20](https://github.com/Bamboosato/secure-sync-memo/pull/20) でUIDの事前登録を廃止し、公開アプリからLINEの案内を除いた。Googleログイン済みの新規UIDの連携、未認証とGoogle以外の拒否、別UIDへの配送分離を自動試験で確認した（T04、T16、T18）。反映後はHostingとFunctionsの稼働を確認した。別のGoogleアカウントによる実LINEでの新規連携は未確認。
- Secret Managerから連携フレーズを読み込む変更では、設定値との完全一致、部分一致の通常本文扱い、フレーズが空白の場合の通常受信をWebhook試験で確認した。この変更の本番反映と実LINE試験は未実施。

## 11. 導入・残課題

### ローカル確認

Node.js 22、Java、Firebase CLIを用意して以下を実行する。Emulatorはデモプロジェクトを使う。Webhook試験は合成署名、ダミーの連携フレーズ、LINE APIモックを使用する。`npm test` ではEmulator専用のクライアント試験をスキップし、`npm run test:line-client` で実行する。

```sh
npm ci
npm --prefix functions ci
npm --prefix functions test
npm --prefix functions run typecheck
npm run test:line-backend
npm run test:line-client
npm run test:rules
npm test
npm run typecheck
npm run build
```

### 検証環境の導入

1. 対象のFirebaseプロジェクトとLINE公式アカウントを確認する。Functionsは第2世代・Node.js 22・東京（`asia-northeast1`）。デプロイ前にFirestoreの配置とBlazeの有効状態を確認する。予算通知を使う場合も利用料は継続して計上される。 [Firebaseのランタイム](https://firebase.google.com/docs/functions/manage-functions?gen=2nd)・[リージョン](https://firebase.google.com/docs/functions/locations)
2. LINE Developers ConsoleでMessaging APIを準備する。チャネルシークレット、アクセストークン、管理者が案内に使う連携フレーズは、対象プロジェクトのSecret Managerに `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`LINE_LINK_COMMAND` として登録する。参照するFunctionsは `lineWebhook` のみ。秘密値はコンソールまたはCLIの対話入力で扱う。[Firebaseのシークレット設定](https://firebase.google.com/docs/functions/config-env#secret-manager)
3. `functions/.env.<プロジェクトID>` に `LINE_CHANNEL_ID`（Messaging APIの数値ID）と `LINE_APP_ORIGIN`（返信リンクに使うHTTPSオリジン）を設定する。Functionsの有効化と新規受信に `LINE_INTEGRATION_ENABLED=true` と `LINE_RECEIVING_ENABLED=true` を設定する。どちらも既定値は `false`。非対話でデプロイする場合は `LINE_DAILY_LIMIT` と `LINE_LINK_LIMIT` も明記する。従来と同じ上限を使う場合は `100`（JST日別・UIDごと）と `3`（10分単位・送信元ごと）。UIDの事前登録設定は廃止済み。設定ファイルはローカルで管理する。
4. PWAのビルドに `VITE_LINE_INTEGRATION_ENABLED=true` を設定し、`npm run build` を実行する。初回は対象プロジェクトを明示し、以下の順に反映する。必要な場合は期限切れ文書の掃除に限り `linePairing`、`lineLinkTokens`、`lineLinkThrottle` の `expiresAt` にTTLを設定する。

   ```bash
   firebase deploy --project "対象プロジェクトID" --only "firestore:rules,firestore:indexes,functions:line-integration"
   firebase deploy --project "対象プロジェクトID" --only hosting
   ```

5. LINE Developers Consoleへ `lineWebhook` の直接HTTPS URLを登録し、署名検証、Webhookの利用と再配信を確認する。公式アカウントの自動応答との競合を確認する。検証者に手順を個別に渡し、連携開始、認証・ロック解除・同意、公式連携、送信、取り込み、編集後の送信取消、別UIDへの分離を順に確認する。 [アカウント連携](https://developers.line.biz/en/docs/messaging-api/linking-accounts/)・[署名検証](https://developers.line.biz/en/docs/messaging-api/verify-webhook-signature/)・[受信と再配信](https://developers.line.biz/en/docs/messaging-api/receiving-messages/)
6. 新規受信を止める場合は `LINE_RECEIVING_ENABLED=false` にする。連携開始・確定と新規受信を停止し、既存メモ、残Inbox、取消、解除は維持する。

公式アカウントへのリンクと連携フレーズは管理者が個別に渡す。フレーズを含む秘密値はSecret Managerに保存する。ローカルでAuth・Firestore・Functions Emulatorに接続する場合は、Viteの開発モードで `demo-` から始まるプロジェクトIDと `VITE_FIREBASE_USE_EMULATORS=true` を使う。

2026-12-01に公式仕様を照合。link tokenは10分・一回限り。返信トークンは一回限りで、通常は受信から1分以内に使用する。再配信の順序と到達は保証されず、返信の失敗は保存に影響させない。LINEのAPIレート制限で429が返る場合があり、返信と連携開始にはそれぞれ失敗時の扱いを設ける。利用目的、平文にアクセスできる範囲、編集後・ゴミ箱内も含む送信取消時の完全削除、解除方法を事前に明示し、各利用者の同意を得る。[Messaging APIリファレンス](https://developers.line.biz/en/reference/messaging-api/)・[LINE Developers Agreement](https://terms2.line.me/LINE_Developers_Agreement?lang=en)

### クライアントで呼び出すAPIと連携リンク

- `lineBeginPairing({ linkToken })` はGoogleログイン済みUIDに対して世代を固定し、`{ existingKeyId }` を返す。クライアントはロック解除を確認し、同意後に既存鍵を開くか候補鍵を生成する。DEKはブラウザ内で扱う。
- `linePreparePairing({ linkToken, consentVersion: 1, keyId, candidateKey? })` は `{ accountLinkUrl }` を返す。新規鍵のみ `candidateKey` に `publicKeySpki`、`privateKeyIv`、`privateKeyCiphertext` を指定する。同じリンクの再送が必要になった場合はLINEからやり直す。アプリは `lineConfig/current` で連携確定を確認する。
- `lineUnlink({})` は本人認証で解除する。`lineDiscardInbox({ confirmed: true, ids })` は事前確認した本人の未取込分を1回につき最大100件処理し、`{ discarded }` を返す。他UIDのIDには作用しない。
- `/line-link#lineLinkToken=…` のフラグメントで短命tokenを渡す。Hostingの `/line-link` 応答は `no-store` と `no-referrer` を指定する。フラグメントはHTTPリクエストに含まれず、アプリ起動時に履歴から除いてメモリで扱う。Service Workerは共通の静的アプリシェルをキャッシュする。LINEの公式確認画面に遷移するときはLINE側のURLクエリに `linkToken` と `nonce` を渡す。
- T24では、実LINEの連携に成功したという運営者の報告がある。LINE内・外部ブラウザそれぞれでの認証経路は未確認。埋め込みブラウザで `disallowed_useragent` 等が出た場合は、元の返信リンクをLINEから外部ブラウザで開く。期限切れ時はLINEから開始し直す。 [Google OAuthの埋め込みブラウザの制約](https://developers.google.com/identity/protocols/oauth2/policies)

### iOS PWA・PCの実機受入

1. 検証用チャネルで本人だけに案内し、LINEで案内された連携フレーズを送信する。返信リンクからGoogle認証、ロック解除、同意、LINEの公式確認を進め、設定が「連携済み」になることを確認する。
2. iOS PWAとPCの両方でロックする。LINEから本文付きテキストとURLを送信し、一方を解除してLINEタグと本文を確認する。もう一方を解除して同じメモが重複せず表示されることを確認する。手動保存モードで普通のメモを編集中にも繰り返し、下書きが残ることを確認する。
3. アプリをバックグラウンドに移し、LINEからテキストを送信して復帰する。通信を切断した状態でも試し、復旧後に反映されることを確認する。
4. 取り込んだLINEメモを編集し、LINEから送信取消する。メモと下書きが消え、本文なし通知が出ることを確認する。別のメモをゴミ箱へ移した場合や、オフラインの保留書き込みがある場合も、再接続後にメモが復活しないことを確認する。
5. ロック中にLINEから送り、ロック画面で連携を解除する。追加の送信は受け取らず、ロック解除後に残Inboxだけが取り込まれることを確認する。最後に招待した別UIDと別LINEアカウントで、受信と取消が混ざらないことを確認する。

## 改訂履歴
- v0.4 実装照合（2026-12-01）: 現行のFunctions・PWA・Rules、Googleログインからの本人連携、Secret Managerでの連携フレーズ管理と受入状況を反映。
- v0.4 追補（2026-12-01）: 送信取消時の完全削除方針を確定。短命link tokenレコードとメッセージIDの共通エンコードを明記。
- v0.4: DR-01〜04追補、公式仕様照合、送信取消の完全削除案を追加（承認待ち）。
- v0.1: 初期個人利用案。
- v0.2: 共通公式アカウント、招待制複数UID、公式アカウント連携API、利用者分離・再連携競合・費用制御を追加。既存のメモ変換・自動取り込み仕様を維持。
- v0.3: P1-01〜03、P2-01〜05、P3-01〜03を反映しT21〜T26を追加。

## 付録 A. レビュー指摘対応表
| ID | 反映先 | 対応内容・確認条件 |
|---|---|---|
| P1-01 | §3–5, T21 | linkedAtと世代の再検証、旧イベント拒否 |
| P1-02 | §3–4, T22 | 候補鍵分離、原子的確定、競合拒否 |
| P1-03 | §7, T23 | 事前事後状態、予約IDの迂回防止 |
| P2-01 | §4, T24 | 外部ブラウザ導線、PoCで必要性判断 |
| P2-02 | §4・8, T25 | ロック中の解除 |
| P2-03 | §3・5, T18 | 発行頻度制限、不要な書込抑制 |
| P2-04 | §5, T14 | 再配信時の受信済み返信 |
| P2-05 | §8, T26 | 外部通信の確認と必要時の制限 |
| P3-01 | §6 | 取り込み日時を維持 |
| P3-02 | §3・5, T18 | JST日付境界 |
| P3-03 | 要件 §2 | テーブル分断修正 |

設計反映済みであり、実装・試験合格を意味しない。追加判断: 同一ミリ秒のイベント拒否、連携開始3回/10分、未連携イベントの不要なroute省略、LINE予約IDの新規作成制限。差分レビューで確認する。

## 付録 B. 公式仕様照合（2026-12-01）
- [アカウント連携](https://developers.line.biz/ja/docs/messaging-api/linking-accounts/): 友だち追加、10分・一回限りのlink token、nonce 10〜255文字、成功/失敗イベント、無効token時はイベントなし。設計整合。
- [Webhook受信](https://developers.line.biz/en/docs/messaging-api/receiving-messages/): 再配信は順序逆転・重複があり得る。イベント識別にはwebhookEventId、メモ/取消の対象識別にはmessage.idを使用する。再配信は完全な配送保証ではない。非同期処理は推奨だが初期は短い永続化処理を応答前に完了させ、応答後の未保証処理に依存しない。取消後の閲覧・利用防止が推奨されるため完全削除案へ変更。
- [署名検証](https://developers.line.biz/ja/docs/messaging-api/verify-webhook-signature/): 未改変rawBody、HMAC-SHA256、署名ヘッダーの検証に整合。
- 返信はベストエフォート。返信トークンの制限、APIレート制限、料金と利用規約はPR-2の文書照合項目。現行の試験状況は第10節に記載。

## 付録 C. 追補対応
| ID | 反映先 | 確認条件 |
|---|---|---|
| DR-01 | §3・4/T22 | 解除前世代の確定拒否 |
| DR-02 | §6/T25 | 残Inbox取込・監視終了 |
| DR-03 | §3・5・8/T09・19 | cancelledAt通知、公式推奨に沿う完全削除案 |
| DR-04 | §2/T20 | アクセストークンの秘密管理 |
