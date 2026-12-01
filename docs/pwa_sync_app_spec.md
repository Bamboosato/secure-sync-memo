# 個人用セキュア同期メモ PWA 要件・設計書および実装指示書

本書は、複数端末（スマートフォン・Windows・Mac）間でメモを同期するPWAの基本機能を対象とします。LINE連携の固有要件と処理は [LINE連携の追加要件定義書](./line-integration-requirements-v0.4.md) と [詳細設計書](./line-integration-detailed-design-v0.4.md) にまとめています。

---

## 1. プロジェクト概要と基本要件

| 項目 | 決定事項・方針 |
| :--- | :--- |
| **アプリ形態** | 軽量な Web アプリ（PWA：ホーム画面追加・スタンドアロン起動・オフライン閲覧対応） |
| **対象端末** | スマートフォン（iOS Safari / Android Chrome）、PC（Windows / Mac の Chrome・Edge 等） |
| **利用範囲** | 個人利用（他者とのデータ共有・共同編集機能は MVP では実装しない） |
| **インフラ基盤** | Firebase Authentication・Cloud Firestore・Hosting。LINE連携にはCloud Functions第2世代を追加 |
| **コスト方針** | 通常メモはSparkプランの範囲で運用可能。LINE FunctionsのデプロイにはBlazeが必要。[Firebaseの料金](https://firebase.google.com/pricing) |
| **セキュリティ** | 通常メモの本文はクライアント側で暗号化し、Firebase Security Rulesで本人アクセスを制御する |
| **同期・競合** | 自動同期または 1 アクション（同期ボタン等）による同期。競合時は **最後の書き込み優先（LWW）** で上書き |

---

## 2. 技術スタック

軽量性と PWA 対応のしやすさ、Web Crypto API / Firebase SDK との親和性を重視した構成です。

* **フロントエンド** TypeScript + Vite + React 19
* **PWA化** `vite-plugin-pwa` でService Workerと `manifest.webmanifest` を生成し、アプリシェルをキャッシュする
* **基盤** Firebase JS SDK v11（モジュラー方式）
  * **認証** Firebase AuthenticationのGoogleログイン
  * **データベース** Cloud Firestore
  * **ホスティング**: Firebase Hosting（無料 SSL 配信・CDN）
* **暗号化**: ブラウザ標準の [Web Crypto API](https://developer.chrome.com/docs/modern-web-guidance/guides/security/client-side-encryption)（外部の暗号化ライブラリは原則不要）

---

## 3. データモデル設計（Cloud Firestore）

メタデータ（一覧表示・ソート・タイトル検索用）のみ平文で保持し、本文や機密設定項目はすべてクライアント側で暗号化してから保存するハイブリッド構成とします。

### 3.1 ユーザー設定・鍵管理ドキュメント: `/users/{uid}`

| フィールド名 | 型 | 暗号化 | 説明 |
| :--- | :--- | :--- | :--- |
| `kdfSalt` | `string` | 平文 | PBKDF2 用のランダムソルト（16 バイト以上、Base64） |
| `kdfIterations` | `number` | 平文 | PBKDF2 の反復回数（初期値: `600000`） |
| `wrappedDek` | `object` | 暗号化 | KEK で暗号化した DEK（`{ iv: string, data: string }`） |
| `keyCheck` | `object` | 暗号化 | パスフレーズ／DEK の正誤判定用ダミー暗号データ（`{ iv: string, data: string }`） |
| `updatedAt` | `timestamp` | 平文 | 鍵設定の最終更新日時 |

### 3.2 メモドキュメント: `/users/{uid}/notes/{noteId}`

| フィールド名 | 型 | 暗号化 | 説明 |
| :--- | :--- | :--- | :--- |
| `title` | `string` | 平文 | 一覧表示・ローカル検索用のタイトル（機密語を含めない運用を推奨） |
| `tags` | `string[]` | 平文 | 分類・検索用。タグなしは空配列 |
| `iv` | `string` | 平文 | 本文暗号化に使用した 12 バイトのランダム IV（Base64） |
| `ciphertext` | `string` | **E2EE** | JSON `{"body":"…"}` をAES-256-GCMで暗号化した値（Base64） |
| `encVersion` | `number` | 平文 | 暗号化フォーマットバージョン（初期値: `1`） |
| `createdAt` | `timestamp` | 平文 | 作成日時 |
| `updatedAt` | `timestamp` | 平文 | 最終更新日時（同期・並び替え用） |
| `isDeleted` | `boolean` | 平文 | ゴミ箱への移動を表す論理削除フラグ |
| `isPinned` | `boolean` | 平文 | ピン止め。既存データとの互換のためRules上は任意 |
| `sortOrder` | `number` | 平文 | エリア内の並び順。既存データとの互換のためRules上は任意 |

---

## 4. セキュリティ・暗号化設計（E2EE + リカバリーキー）

パスフレーズの変更やリカバリーキーによる復旧を容易にするため、**エンベロープ暗号化（DEK / KEK の 2 層構造）** を採用します。

### 4.1 鍵の役割と導出仕様

1. **DEK（データ暗号化鍵）**:
   * 初回セットアップ時にブラウザ内でランダム生成する **AES-256-GCM** 鍵（256 ビット）。
   * メモ本文（`ciphertext`）および `keyCheck` の暗号化・復号に使用します。
2. **KEK（鍵暗号化鍵）**:
   * ユーザーが入力したマスターパスフレーズと `kdfSalt` から、**PBKDF2（HMAC-SHA-256）** で導出する鍵です。
   * 反復回数は [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) の推奨基準に従い **600,000 回以上** に設定します。
   * DEK をラップ（暗号化）して `wrappedDek` として Firestore に保存するためだけに使用します。
3. **リカバリーキー**:
   * 初回セットアップ時にのみ、生成したDEKの生バイト列をBase32のリカバリーキーとして画面に表示し、ユーザーに安全な場所へ控えてもらいます。
   * パスフレーズを忘れた場合でも、リカバリーキーから DEK をインポートしてデータを復号し、新しいパスフレーズで DEK を再ラップできます。

### 4.2 暗号化・復号の厳守事項

* **IV（初期化ベクトル）の使い回し禁止**: `crypto.subtle.encrypt` を呼ぶたびに `crypto.getRandomValues(new Uint8Array(12))` で新しい 12 バイトの IV を生成し、暗号文と一緒に保存してください。
* **鍵のメモリ・ブラウザ保持** 復号に使うDEKはメモリ上の状態に保持します。端末記憶を選んだ場合は、`extractable: false` の `CryptoKey` をIndexedDBに保存します。ロックとログアウトでは端末内の鍵キャッシュを消去します。

### 4.3 Firebase Security Rules

[firestore.rules](../firestore.rules) は既定で拒否し、通常メモと鍵設定の本人アクセスをパス別に許可します。書き込みにはフィールドの型・サイズとメモの `createdAt` の不変性を検証します。LINEの設定・Inbox・取り込み記録と予約メモIDには、LINE専用の許可条件が適用されます。 [LINEのRules設計](./line-integration-detailed-design-v0.4.md#7-security-rules)

---

## 5. 同期・オフライン・PWA 設計

### 5.1 オフライン永続化と同期タイミング

* **Firestore オフラインキャッシュ**: Web SDK の初期化時に `persistentLocalCache({ tabManager: persistentMultipleTabManager() })` を有効化し、オフライン時でも IndexedDB から即座に読み書きできるようにします（[Access data offline | Firestore](https://firebase.google.com/docs/firestore/manage-data/enable-offline)）。
* **通常メモの同期** 未保存の下書きはメモリ上の編集状態に保持します。手動モードでは「保存・同期」を押し、自動モードでは入力停止から約2秒後に本文を暗号化して `setDoc` します。オフラインで保存した書き込みはFirestoreのローカルキャッシュに保持され、接続復旧後に同期します。
* **チェックリスト操作** 下書きのない既存メモのプレビューでチェック項目を切り替えると、個別に保存を予約します。編集中のメモでは下書きに反映します。
* **状態表示** ヘッダーに同期中、未保存、オフラインなどの状態を表示します。

### 5.2 競合（コンフリクト）解決

* 通常メモの同一ドキュメントへの保存は **最後に確定した書き込みが有効** になります。`updatedAt` は一覧の取得・表示と並び順の補助に使います。
* LINEの取り込みは対応するInbox・メモ・取り込み記録をトランザクションで処理します。取り込み以外で同じ予約IDのメモを作成する操作と、取消済みメモへの保留書き込みはRulesで制限されます。

### 5.3 PWA・マルチ端末要件

* `vite.config.ts` でアプリ名、アイコン（192×192、512×512）、スタンドアロン表示、テーマ色を指定します。PWAの更新は通知から適用し、下書きがあるときは確認を表示します。
* レスポンシブ UI（スマホの片手操作を意識した下部/上部アクションバーと、PC でのキーボードショートカット `Ctrl/Cmd + S` 等に対応）。
* ログアウトではメモリ上の鍵を破棄し、Firestoreを終了してIndexedDBキャッシュの消去を試みます。別タブがキャッシュを使用中の場合は消去に失敗することがあります。

---

## 6. 画面・機能要件（MVP）

1. **ログイン画面**: Firebase Auth（Google ログインボタン等）によるサインイン。
2. **初回暗号化セットアップ画面**（`/users/{uid}` が未作成の場合）:
   * マスターパスフレーズの登録（強度チェック・確認入力）。
   * DEK 生成・リカバリーキーの 1 回限りの表示と「控えました」確認チェック。
3. **ロック解除画面**（ログイン済み・メモリ上に DEK がない場合）:
   * マスターパスフレーズ入力による `wrappedDek` 復号と `keyCheck` 検証。
   * 「リカバリーキーで復元する」導線。
4. **メイン画面（一覧・検索・編集）**:
   * 左ペイン（PC）/ 一覧画面（スマホ）: メモタイトル・更新日時一覧、平文タイトルでのインクリメンタル検索、新規作成ボタン。
   * 右ペイン（PC）/ 詳細画面（スマホ）: タイトル・本文の編集、Markdownプレビュー、保存・同期、ゴミ箱操作。
5. **設定モーダル / 画面**:
   * マスターパスフレーズの変更（現在のパスフレーズで DEK を復号し、新しいパスフレーズで再ラップ）。
   * 手動保存と自動保存の切り替え。
   * ロックとログアウト。LINE連携が有効な環境では連携状態と解除操作を表示。

---

## 7. 初期MVPの実装手順

以下は通常メモの初期MVPを実装したときの手順です。現行のセットアップと試験コマンドは [README](../README.md) を参照してください。

### 7.1 実装ステップ

1. **Step 1: プロジェクト初期化**
   * Vite + TypeScript（React 等）でプロジェクトを作成し、`firebase` と `vite-plugin-pwa` を導入する。
   * 環境変数（`.env.local`）で Firebase 設定（`VITE_FIREBASE_API_KEY` 等）を読み込めるようにし、`.gitignore` に `.env*` を含める。
2. **Step 2: 暗号化モジュール（`src/lib/crypto.ts`）の実装と単体テスト**
   * `deriveKekFromPassphrase(passphrase, salt, iterations)`
   * `generateDek()` / `exportRecoveryKey(dek)` / `importRecoveryKey(recoveryKey)`
   * `wrapDek(dek, kek)` / `unwrapDek(wrappedDek, kek)`
   * `encryptText(plainText, dek)` / `decryptText(ciphertext, iv, dek)`
   * まずは暗号化・復号・リカバリーキー復元のユニットテスト（Vitest 等）を作成し、すべてパスすることを確認する。
3. **Step 3: Firebase 連携とデータアクセス層（`src/lib/firebase.ts`, `src/lib/notes.ts`）**
   * Firebase Auth 初期化、Firestore 初期化（`persistentLocalCache` 有効化）。
   * 通常メモと鍵設定の本人アクセスを制限する。現行のRulesは第4.3節を参照。
4. **Step 4: UI・PWA・同期ロジックの実装**
   * 第 6 節の全画面・状態遷移（未ログイン → 初回セットアップ or ロック解除 → メイン画面）を実装する。
   * `vite-plugin-pwa` の設定を行い、ビルド後に Service Worker と Manifest が正しく認識されることを確認する。
5. **Step 5: 動作確認とセキュリティチェック**
   * Firestore コンソール上で `ciphertext` が暗号化文字列になっており、平文が保存されていないことを目視確認する。
   * 2 つの異なるブラウザ（またはシークレットウィンドウ）で同一アカウントにログインし、メモの同期と LWW 上書きが動作することを確認する。

### 7.2 実装時の禁止事項・注意点

* 暗号文・パスフレーズ・DEK・リカバリーキーを `console.log` 等に出力しないこと。
* AES-GCM の IV を固定値にしたり使い回したりしないこと。
* Firebase の API キーをハードコードせず環境変数から読み込むこと（公開設定であっても構成管理のため分離する）。
* 大量の不要な `onSnapshot` リスナーや高頻度な書き込みループを発生させず、Spark プランの無料枠を意識した実装にすること。
