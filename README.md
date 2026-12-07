# Secure Sync Memo (`v0.1.0`)

複数端末（スマートフォン・Windows・Mac）間で安全にメモを同期・管理できる、個人用エンドツーエンド暗号化（E2EE）対応の軽量 PWA（Progressive Web App）です。

- **アプリ URL**: https://memo.bamboosato.com/

通常メモの仕様は [PWA 要件・設計書](./docs/pwa_sync_app_spec.md)、LINE連携は [追加要件定義書](./docs/line-integration-requirements-v0.4.md) と [詳細設計・導入手順](./docs/line-integration-detailed-design-v0.4.md) を参照してください。

---

## 主な機能

- **通常メモのクライアント側 E2EE（AES-256-GCM）**
  - メモ本文をブラウザ内で暗号化・復号します。Cloud Firestoreには本文の暗号文とランダムIVを保存し、一覧・検索用のタイトルやタグは平文で保持します。
  - メモ本文の暗号化ごとに 12 バイトの新しいランダム IV を生成します。
- **エンベロープ暗号化（DEK / KEK）とリカバリーキー**
  - 初回セットアップ時にデータ暗号化鍵（DEK）をランダム生成し、マスターパスフレーズから PBKDF2-HMAC-SHA-256（`600,000` 回反復）で導出した KEK でラップして保存します。
  - 1 回限り表示される Base32 リカバリーキーにより、パスフレーズ忘れ時の復元・再設定に対応しています。
  - 設定画面からマスターパスフレーズの変更（DEK 再ラップ）が可能です。
- **メモのピン止め・同一エリア内並び替え・モバイルスワイプ操作**
  - メモをピン止めして「ピン止め」と「その他のメモ」の表示エリアに分離でき、両エリアが揃う場合は薄い境界線で区切って表示します（ピン止め／解除時は移動先エリアの先頭へ配置）。
  - 同一エリア内で中点法（`sortOrder`）による並び替えに対応しており、通常は 1 ドキュメントのみの更新で無料枠の書き込みを抑えつつ、編集・保存後も手動の並び順を維持します（間隔が狭まった場合のみ自動リバランス）。
  - **操作方法**: カード長押しドラッグ（マウス・タッチ）による並び替え、キーボードの `↑` / `↓`（`Home` / `End`）によるエリア横断のアクティブメモ切替え、`Shift + ↑` / `↓` による同一エリア内の並び替えに対応しています。
  - **モバイルスワイプ**: スマホ幅ではカードを右へスライドしてピン止め／解除、左へスライドして削除ボタン（確認ダイアログ付き）を表示できます。
- **プレビュー優先表示・閲覧モード**
  - 既存メモを選択した際はデフォルトで Markdown プレビュー表示となり（タブ順は左「プレビュー」、右「編集」）、新規メモ作成時は編集タブから開始します。
  - プレビュー表示中はタイトル・タグも閲覧専用となり、モバイル閲覧時の誤タップによるキーボード起動を防ぎます。
- **オフライン対応・同期・競合解決**
  - Cloud Firestore の `persistentLocalCache`（マルチタブ対応）により、オフライン時でも閲覧・作成・編集が可能です。
  - 手動保存（「保存・同期」ボタン / `Ctrl + S`・`Cmd + S`）と自動デバウンス保存（2 秒）を切り替えられます。
  - 通常メモの保存が競合した場合は、最後に確定した書き込みが有効になります。
- **LINEからのメモ取り込み**
  - 管理者が個別に渡す案内から連携を始め、Googleログイン、アプリのロック解除と同意、LINE側の確認を経て本人のアカウントに紐づけます。
  - 受信テキストは暗号化してInboxに保持します。アプリがオンラインでロック解除済みになると、タグ `LINE` の通常メモとして自動で取り込みます。LINEで送信取消すると、対応するメモは編集済み・ゴミ箱内も含めて削除されます。
  - LINEと受信Webhookは受信時にテキストを平文で扱います。取り込み後の本文は通常メモと同じ方式でブラウザ内で暗号化します。
- **PWA / レスポンシブ UI**
  - `vite-plugin-pwa` による Service Worker・Web App Manifest を備え、ホーム画面追加やスタンドアロン起動に対応しています。
  - 手動更新方式（`registerType: 'prompt'`）と更新通知バナーを採用しており、新バージョン公開時もロック解除直後や編集中の意図しない自動リロードを防ぎます。
  - PC は 2 ペイン、モバイルは一覧／編集のドリルダウン表示で操作でき、ライト／ダークモードに自動適応します。
  - タイトル・タグによるインクリメンタル検索を備えています（検索・タグ絞り込み中もピン止め操作は可能）。
- **端末内鍵キャッシュ・iOS 自動入力対応・セキュアログアウト**
  - 個人用端末向けに「この端末では次回からパスフレーズを省略する」オプションを備えており、平文パスフレーズや生 DEK は保存せず、`extractable: false` の `CryptoKey` のみを端末内の IndexedDB に保持します（共有端末ではオフで利用可能）。
  - パスフレーズフォームに `autoComplete="username"` を併用し、iOS Safari / iCloud キーチェーン（Face ID）等でのパスワード保存・自動入力に対応しています。
  - 「今すぐロック」でメモリ上の鍵を破棄し、端末の鍵キャッシュを消去します。「ログアウト」ではさらにFirestoreのIndexedDBキャッシュの消去を試み、画面を再読み込みします。別タブが開いていると、Firestoreキャッシュの消去に失敗する場合があります。

---

## セキュリティ・データモデル概要

| パス | 用途 | 暗号化方針 |
| :--- | :--- | :--- |
| `/users/{uid}` | 鍵導出パラメータ・ラップ済み DEK・鍵検証データ | `kdfSalt` / `kdfIterations` は平文、`wrappedDek` / `keyCheck` は暗号化 |
| `/users/{uid}/notes/{noteId}` | メモメタデータおよび暗号化本文 | `title` / `tags` / `isPinned` / `sortOrder` / `iv` / 日時は平文、`ciphertext` は AES-256-GCM 暗号化 |
| `/users/{uid}/lineConfig/current` | LINE連携状態・鍵 | 公開鍵と、ブラウザでDEKによって暗号化した秘密鍵を保持 |
| `/users/{uid}/lineInbox/{id}` | 取り込み前のLINE受信テキスト | 本文全体を受信時に暗号化。取り込みまで暗号文を保持 |
| `/users/{uid}/lineReceipts/{id}` | LINEメモの取り込み・取消記録 | 状態と日時を保持 |

[firestore.rules](./firestore.rules) ではデフォルト全拒否を前提とし、`request.auth != null && request.auth.uid == userId` の本人アクセス限定、必須フィールド・型・サイズ制限・`createdAt` の不変性に加え、既存ドキュメント互換の任意フィールドとして `isPinned`（`bool`）および `sortOrder`（有限範囲の `number`）を検証しています。

> **運用上の注意**: 一覧表示と検索をクライアント側で行うため、`title` と `tags` は平文で保存されます。タイトルには機密語を含めない運用を推奨します。

---

## 技術スタック

- **フロントエンド**: React 19 + TypeScript + Vite + Lucide Icons + `@dnd-kit`（並び替え）
- **PWA**: `vite-plugin-pwa`（Workbox `generateSW`）
- **暗号化**: ブラウザ標準 Web Crypto API（PBKDF2-HMAC-SHA-256 / AES-256-GCM）
- **基盤** Firebase Authentication / Cloud Firestore / Firebase Hosting、LINE受信と連携にはCloud Functions第2世代（Node.js 22）
- **テスト** Vitest、Node.jsのテストランナー、Firestore Emulator

---

## セットアップとローカル開発

### 1. 依存パッケージのインストール

LINE Functionsと関連テストにはNode.js 22を使います。

```bash
npm ci
npm --prefix functions ci
```

### 2. Firebase 環境変数とプロジェクト設定

1. Firebase プロジェクトを作成し、**Authentication（Google ログイン）**・**Cloud Firestore（Standard Edition）**・**Firebase Hosting** を有効化します。
2. サンプルファイルをコピーして値を設定します（いずれも `.gitignore` 対象です）。

```bash
cp .env.example .env.local
cp .firebaserc.example .firebaserc
```

`.env.local` に Firebase Web アプリの設定値を記入します：

```env
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_STORAGE_BUCKET=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
```

`.firebaserc` の `default` に Firebase プロジェクト ID を記入します。

### 3. 開発サーバー起動

```bash
npm run dev
```

ローカル開発で実際のFirebaseプロジェクトに接続する場合は、Firebaseコンソールの **Authentication > Settings > 承認済みドメイン** に `localhost` が登録されていることを確認してください。Emulator接続は、Viteの開発モードで `demo-` から始まるプロジェクトIDと `VITE_FIREBASE_USE_EMULATORS=true` を使います。

### 4. LINE連携を有効にする場合

PWAは `VITE_LINE_INTEGRATION_ENABLED=true` を設定してビルドします。Functions側の `LINE_INTEGRATION_ENABLED` と `LINE_RECEIVING_ENABLED` は、新規受信を有効にする環境で `true` に設定します。LINEチャネルの情報と連携フレーズはサーバー側で管理し、フレーズの値はSecret Managerの `LINE_LINK_COMMAND` に登録します。初回導入にはFirestore Rules・インデックス、Functions、Hostingの反映とLINE側のWebhook登録が必要です。 [詳しい設定と導入手順](./docs/line-integration-detailed-design-v0.4.md#11-導入残課題)

---

## テスト・ビルド・デプロイ

```bash
# フロントエンドの単体テストと型チェック
npm test
npm run typecheck

# LINE FunctionsのビルドとWebhook試験
npm --prefix functions test

# ローカルFirestore Emulatorを使う試験
npm run test:rules
npm run test:line-backend
npm run test:line-client

# 本番ビルド（dist/ 配下に PWA アセット・Service Worker を出力）
npm run build
```

Emulator試験にはFirebase CLIとJavaが必要です。通常メモのRulesとHostingを反映する場合は `firebase deploy --project "対象プロジェクトID" --only firestore:rules,hosting` を実行します。LINE Functionsを反映する場合は、上の導入手順で対象プロジェクトとSecret Managerの設定を確認してください。

### GitHub Actions

`main` 向けのPR（Dependabotを含む）と `main` へのpushで、Webのビルド・単体テスト、FunctionsのWebhookテスト、デモFirestoreでのRules・LINEサーバー・クライアントテストを実行します。Node.js 22とJava 21を使用し、本番認証情報の参照やデプロイは行いません。WebとFunctionsの依存監査は Actions の実行サマリーに個別に表示し、現段階ではマージ判定に含めません。
