# chatapp-gateway

LINE / Slack / Mail の Webhook を受け取り、AI エージェントに処理を委譲するゲートウェイサーバー。

## エンドポイント

| パス | 説明 |
|---|---|
| `POST /api/line` | LINE Webhook |
| `POST /api/outlook` | Microsoft Graph メール通知 |
| `POST /api/slack` | Slack Events API |
| `POST /api/teams` | Microsoft Teams / Azure Bot message endpoint |

各チャネル経由で受信した添付ファイルは、minOCR と連携して OCR + 構造化抽出をかけることもできます（[OCR 処理 (minOCR 連携)](#ocr-処理-minocr-連携)）。

---

## Teams の接続手順

このリポジトリで Teams のメッセージを受ける endpoint は `POST /api/teams` です。

受信までの流れは次の通りです。

1. Azure Bot の `Messaging endpoint` に `https://<公開ドメイン>/api/teams` を設定する
2. Teams app package を Teams にアップロードする
3. app を対象の Team / Channel に追加する
4. Channel に投稿すると、このサーバーの `/api/teams` に Activity が届く
5. 受信した投稿は DB の `teams_messages` に保存される

### 1. Teams endpoint を設定する

Azure Portal で、作成済みの Azure Bot を開きます。

1. Azure Portal を開く
2. 上部検索で `Azure Bot` を開く
3. 対象 Bot リソースを開く
4. 左メニューの `Configuration` を開く
5. `Messaging endpoint` に次を入力する

```text
https://<公開ドメイン>/api/teams
```

例:

```text
https://example.ngrok-free.app/api/teams
```

6. `Save` をクリックする

このリポジトリでは [teams.ts](/Users/rhyizm/Repos/chatapp-gateway/src/routes/teams.ts) がこの endpoint を受けます。

### 2. Teams channel を有効化する

同じ Azure Bot 画面で設定します。

1. 左メニューの `Channels` を開く
2. `Microsoft Teams` を選ぶ
3. 利用条件が出たら同意する
4. `Save` をクリックする

### 3. Teams app package をアップロードする

アップロードする ZIP はこれです。

[teams-app.zip](/Users/rhyizm/Repos/chatapp-gateway/teams/generated/teams-app.zip)

この ZIP の直下には次の3ファイルが必要です。

```text
manifest.json
color.png
outline.png
```

Teams にアップロードする `manifest.json` には `$schema` が入っている必要があります。この repo では [manifest.template.json](/Users/rhyizm/Repos/chatapp-gateway/teams/manifest.template.json) から生成します。

アップロード先は次のどちらでも構いません。

1. Teams クライアントの `アプリ` → `カスタムアプリをアップロード`
2. Teams 管理センター / Developer Portal

### 4. Team / Channel に app を追加する

Teams クライアントで作業します。

1. 対象 Team を開く
2. 対象 Channel の右側 `...` を開く
3. `アプリを追加` を選ぶ
4. アップロード済みの app を選ぶ
5. `追加` を押す

RSC `ChannelMessage.Read.Group` が manifest に入っている場合、インストール時または追加時に権限同意が求められます。ここで同意されないと、mention なしのチャンネル投稿は取得できません。

### 5. ローカルで起動する

```bash
npm run dev:7071
```

`local.settings.json` の `Values` に最低限次が必要です。

```json
{
  "Values": {
    "MicrosoftAppId": "<Entra app client id>",
    "MicrosoftAppPassword": "<client secret value>",
    "MicrosoftAppTenantId": "<tenant id>",
    "TEAMS_OAUTH_CONNECTION_NAME": "Microsoft365"
  }
}
```

このファイルの実体は [local.settings.json](/Users/rhyizm/Repos/chatapp-gateway/local.settings.json) です。

### 6. Teams のメッセージが保存されることを確認する

Channel に通常の投稿を 1 件送ります。

正しく届いていれば、次のテーブルに保存されます。

- `teams_messages`
- `teams_attachments`
- `teams_conversation_refs`

この実装で保存している処理は [activity.ts](/Users/rhyizm/Repos/chatapp-gateway/src/lib/teams/activity.ts) です。

### 7. 受信確認コマンド

SQLite / libsql の中身を見る方法は構成次第ですが、まずアプリログで `/api/teams` に届いているか確認してください。

ローカル起動時は、投稿時に `authorization` header 付きで Teams からリクエストが来れば、サーバーログに次のような行が出ます。

```text
[Teams] Incoming auth header present: true
```

### よくある詰まりどころ

- `Messaging endpoint` が `/api/teams` ではない
- Azure Bot の `Microsoft Teams` channel が有効化されていない
- app を Team / Channel に追加していない
- `teams-app.zip` ではなく別の ZIP をアップロードしている
- manifest の `$schema` が欠けている
- RSC 権限同意が済んでいない
- `MicrosoftAppId` / `MicrosoftAppPassword` / `MicrosoftAppTenantId` が `local.settings.json` に入っていない

`teams/azure` の一括デプロイ手順は [teams/azure/README.md](/Users/rhyizm/Repos/chatapp-gateway/teams/azure/README.md)、Teams manifest と詳細セットアップは [teams/README.md](/Users/rhyizm/Repos/chatapp-gateway/teams/README.md) にあります。

---

## Outlook メールの受信手順

このリポジトリで Outlook（Microsoft 365 メールボックス）の新着メールを受ける endpoint は `POST /api/outlook` です。Microsoft Graph の **Change Notification (webhook)** を受けて、本体と添付ファイルを取得し DB / ローカル FS に保存します。

監視対象ユーザーは DB の `outlook_subscriptions` テーブルで管理し、登録・更新・削除は管理 API (`/api/admin/outlook/subscriptions`) 経由で行います。

### クイックスタート（初回セットアップ）

```bash
# 1. DB マイグレーション（outlook_messages / outlook_attachments / outlook_subscriptions を作成）
npm run drizzle:migrate

# 2. local.settings.json の Values に Azure 認証情報 + Outlook 用 env を追加
#    (詳細は「必要な環境変数」を参照)

# 3. サーバ起動（Graph からの validation コールバックを受けるため、サブスク登録より先に起動する）
npm run dev:7071

# 4. 初回サブスクリプションを管理 API 経由で登録
curl -X POST https://<公開ドメイン>/api/admin/outlook/subscriptions \
  -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  -H "Content-Type: application/json" \
  -d '{ "userId": "alice@contoso.com", "folder": "inbox" }'

# 5. 失効を防ぐため、外部スケジューラから 6h ごとに /renew を叩く設定を入れる
#    (詳細は「サブスクリプション延長（cron 用）」を参照)
```

Azure 側のアプリ登録と Graph API 許可がまだなら、先に「Azure 側の Graph API 許可手順」を済ませてから 1〜5 を実行してください。

### 処理フロー

```
Outlook メールボックスに新着
        │
        ▼
Microsoft Graph が POST /api/outlook に通知
        │
        ▼
[1] validationToken があれば即返却（サブスク作成時の検証）
[2] 通知ごとに subscriptionId で outlook_subscriptions を引き当て
    ├─ 台帳に存在しない                     → 無視（ログのみ）
    └─ 台帳の clientState と通知が不一致 → 無視（ログのみ）
[3] 台帳から userId を取得し、resourceData.id（メッセージ ID）と組み合わせる
        │
        ▼
[4] Graph から本体と添付を並列取得
    ├─ GET /users/{userId}/messages/{id}?$select=...
    └─ GET /users/{userId}/messages/{id}/attachments
            └─ size >= 4MB のものは GET /attachments/{id}/$value をストリーム取得
        │
        ▼
[5] outlook_messages にメタ + 本文を upsert
[6] 添付ファイルごとに:
    ├─ attachments/{conversationId}/{name} にファイル保存
    │   ├─ <4MB: インラインの base64 をデコードして writeFile
    │   └─ ≧4MB: $value を pipeline でストリーム保存
    └─ outlook_attachments にメタ登録（保存失敗時は file_path = null）
        │
        ▼
[7] 通知元には 202 を返す（個別の例外はログのみ・通知再送を避ける）
```

実装箇所:

- ルータ: [src/routes/outlook.ts](/Users/rhyizm/Repos/chatapp-gateway/src/routes/outlook.ts)
- 管理ルータ: [src/routes/admin/outlook.ts](/Users/rhyizm/Repos/chatapp-gateway/src/routes/admin/outlook.ts)
- Graph クライアント: [src/lib/graphClient.ts](/Users/rhyizm/Repos/chatapp-gateway/src/lib/graphClient.ts)
- DB 永続化: [src/lib/db/outlookMessages.ts](/Users/rhyizm/Repos/chatapp-gateway/src/lib/db/outlookMessages.ts) / [src/lib/db/outlookSubscriptions.ts](/Users/rhyizm/Repos/chatapp-gateway/src/lib/db/outlookSubscriptions.ts)
- スキーマ: `outlook_messages` / `outlook_attachments` / `outlook_subscriptions` ([src/lib/db/schema.ts](/Users/rhyizm/Repos/chatapp-gateway/src/lib/db/schema.ts))

### 必要な環境変数

`local.settings.json` の `Values` に次を追加します。

```json
{
  "Values": {
    "MicrosoftAppTenantId": "<tenant id>",
    "MicrosoftAppId": "<Entra app client id>",
    "MicrosoftAppPassword": "<client secret value>",
    "OUTLOOK_NOTIFICATION_URL": "https://<公開ドメイン>/api/outlook",
    "CHATAPP_GATEWAY_APIKEY": "<このアプリ自身の管理 API を保護する自前の API キー（Azure とは無関係）>"
  }
}
```

| 変数 | 用途 |
|---|---|
| `MicrosoftAppTenantId` / `MicrosoftAppId` / `MicrosoftAppPassword` | Microsoft Graph のアプリ専用トークン取得（Teams Bot と同じ Entra app の値を共有する。命名は Bot Framework 慣例で `MicrosoftAppPassword` が client secret） |
| `OUTLOOK_NOTIFICATION_URL` | 管理 API 経由でサブスクを作るときの既定 `notificationUrl`。リクエスト body で個別指定すれば上書き可 |
| `CHATAPP_GATEWAY_APIKEY` | このアプリ自身の管理 API を保護する自前 API キー。`/api/admin/*` 全般の `X-API-Key` ヘッダで照合する。**Azure 由来の secret ではなく、`uuidgen` 等で任意に生成した文字列**。未設定なら管理 API は 503 を返す |

監視対象ユーザーは **DB の `outlook_subscriptions` テーブル**で管理し、env では指定しません（複数ユーザー対応のため）。

### Azure 側の Graph API 許可手順

#### 1. Entra ID（Azure AD）にアプリを登録する

1. Azure Portal を開く
2. 上部検索で `Microsoft Entra ID` を開く
3. 左メニュー `アプリの登録` → `新規登録`
4. 名前を入力し（例: `chatapp-gateway-mail`）`登録`
5. 表示された `アプリケーション (クライアント) ID` を控える → `MicrosoftAppId`
6. 同画面の `ディレクトリ (テナント) ID` を控える → `MicrosoftAppTenantId`

#### 2. クライアントシークレットを発行する

1. 左メニュー `証明書とシークレット` を開く
2. `新しいクライアント シークレット` を押す
3. 説明と有効期限を入れて `追加`
4. 表示された `値` を控える → `MicrosoftAppPassword`（**この画面を閉じると再表示できません**）

#### 3. Microsoft Graph の API 許可を付与する

1. 左メニュー `API のアクセス許可` を開く
2. `アクセス許可の追加` → `Microsoft Graph` → `アプリケーションの許可`（**Delegated ではなく Application**）
3. 次の権限を追加する

| 権限 | 用途 |
|---|---|
| `Mail.Read` | メッセージ本体・添付の取得 |
| `MailboxSettings.Read` | （任意）メールボックス設定の参照 |

4. `<テナント名> に管理者の同意を与えます` を押す（テナント管理者権限が必要）
5. すべての権限が `付与済み` になっていることを確認する

> 単一メールボックスのみ監視する運用なら、テナント全体ではなく **Application Access Policy** で対象メールボックスをホワイトリスト化することを強く推奨します（最小権限化）。
>
> ```powershell
> New-ApplicationAccessPolicy -AppId <MicrosoftAppId> `
>   -PolicyScopeGroupId mail-monitor@contoso.com `
>   -AccessRight RestrictAccess `
>   -Description "chatapp-gateway scoped mailbox access"
> ```

#### 4. サブスクリプションを管理 API 経由で登録する

このリポジトリは **`/api/admin/outlook/subscriptions`** に Graph の subscription をラップした管理 API を持っています。Graph を直接叩く必要はありません。

##### 認証

すべての管理 API は `X-API-Key` ヘッダで `CHATAPP_GATEWAY_APIKEY` を一致確認します。env 未設定だと 503、ヘッダ不一致だと 401 を返します。`CHATAPP_GATEWAY_APIKEY` はこのアプリ自身の鍵で、Azure とは無関係です。`uuidgen` 等で任意に生成して env に入れます。

##### 監視ユーザーを 1 人追加する

```bash
curl -X POST https://<公開ドメイン>/api/admin/outlook/subscriptions \
  -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  -H "Content-Type: application/json" \
  -d '{
    "userId": "alice@contoso.com",
    "folder": "inbox"
  }'
```

| フィールド | 値 |
|---|---|
| `userId` | UPN または GUID。必須 |
| `folder` | `"inbox"`（既定） / `"all"`（全フォルダ） |
| `notificationUrl` | 任意。省略時は env `OUTLOOK_NOTIFICATION_URL` を採用 |

サーバ側は `clientState` を行ごとに自動生成（UUID）し、Graph と DB に格納します。レスポンス例:

```json
{
  "subscriptionId": "0fc0df91-...",
  "userId": "alice@contoso.com",
  "resource": "users/alice@contoso.com/mailFolders('Inbox')/messages",
  "expirationDateTime": "2026-04-30T18:00:00.000Z"
}
```

##### 一覧 / 削除 / 再作成

```bash
# 一覧（filter: ?userId=, ?status=active|expired|failed）
curl -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  https://<公開ドメイン>/api/admin/outlook/subscriptions

# 削除（Graph DELETE + 台帳削除を一括）
curl -X DELETE -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  https://<公開ドメイン>/api/admin/outlook/subscriptions/<subscriptionId>

# 失効した行を作り直す（同じ userId / resource / notificationUrl で再 POST）
curl -X POST -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  https://<公開ドメイン>/api/admin/outlook/subscriptions/<oldSubscriptionId>/recreate
```

##### サブスクリプション延長（cron 用）

`messages` リソースのサブスクは **最大 4230 分（約 70 時間）**で失効するため、定期的に延長する必要があります。`/renew` エンドポイントが「失効まで window 時間以内のものを Graph に PATCH + 台帳更新」を一括で行います。

```bash
# 失効まで <24h のものを延長（既定）
curl -X POST -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  "https://<公開ドメイン>/api/admin/outlook/subscriptions/renew"

# window 時間を変えたい場合（1〜48 の範囲）
curl -X POST -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  "https://<公開ドメイン>/api/admin/outlook/subscriptions/renew?windowHours=12"
```

戻り値は `{ examined, succeeded, failed, results: [...] }`。失敗したサブスクは `status` が `expired`（404/410）または `failed`（その他）に書き換わり、`/recreate` で復旧できます。

**外部スケジューラから 6 時間ごとに叩く運用**を推奨します。例:

**GitHub Actions** (`.github/workflows/outlook-renew.yml`):

```yaml
name: outlook-renew
on:
  schedule:
    - cron: "0 */6 * * *"  # 6 時間ごと
  workflow_dispatch:
jobs:
  renew:
    runs-on: ubuntu-latest
    steps:
      - run: |
          curl -fsS -X POST \
            -H "X-API-Key: ${{ secrets.CHATAPP_GATEWAY_APIKEY }}" \
            "${{ secrets.OUTLOOK_BASE_URL }}/api/admin/outlook/subscriptions/renew"
```

**Azure Functions Timer trigger** (`function.json`): 同じ Function App 内に置けば、`CHATAPP_GATEWAY_APIKEY` を共有でき、内部 URL で叩けます。

```json
{
  "bindings": [
    { "name": "timer", "type": "timerTrigger", "direction": "in", "schedule": "0 0 */6 * * *" }
  ]
}
```

**cron (Linux サーバ常駐運用)**:

```cron
0 */6 * * * curl -fsS -X POST -H "X-API-Key: ${CHATAPP_GATEWAY_APIKEY}" \
  https://<公開ドメイン>/api/admin/outlook/subscriptions/renew >/dev/null
```

ポイント:

- `notificationUrl` は管理 API 経由で固定されるため、`OUTLOOK_NOTIFICATION_URL` を変えるだけでは既存サブスクは動きません。**env を変えたら一旦 DELETE → 再 POST するか、`/recreate` を叩く**必要があります
- 作成時に Graph が `validationToken` 付きで `notificationUrl` を叩いてくるので、サーバーが起動している状態で実行する（[outlook.ts](/Users/rhyizm/Repos/chatapp-gateway/src/routes/outlook.ts) の冒頭で対応済み）

### サブスクリプションの状態を直接確認する

管理 API 経由でうまく行かないときに DB を直接見る:

```bash
sqlite3 data/app.db "SELECT subscription_id, user_id, status, expiration_date_time, last_error FROM outlook_subscriptions;"
```

`status` が `failed` / `expired` の行は `/recreate` で作り直せます。`last_error` に直近の失敗メッセージが残ります。

### よくある詰まりどころ

- `API のアクセス許可` で `Delegated` を選んでしまっている（client credentials flow には `Application` が必要）
- 管理者の同意 (`Grant admin consent`) を押し忘れている
- `notificationUrl` がローカルアドレスのまま（公開 HTTPS が必要 → ngrok / Azure Functions 等）
- `CHATAPP_GATEWAY_APIKEY` 未設定で管理 API が 503 を返す
- 通知が届いているのに保存されない → `outlook_subscriptions` に該当 `subscriptionId` が無い（DB を直接確認）か、`clientState` がずれている（[outlook.ts](/Users/rhyizm/Repos/chatapp-gateway/src/routes/outlook.ts) のログを確認）
- `expirationDateTime` を過ぎてサブスクが失効 → 更新ジョブが動いているか確認、必要なら `/recreate`
- `userId` をメールアドレスのエイリアスで登録した（UPN または GUID を指定）
- 複数インスタンスで同時に `/renew` を叩くと PATCH が二重発行される → スケジューラは 1 系統に統一する

---

## Slack チャンネルの追加手順

Slack の特定チャンネルにカスタム処理（Codex 呼び出しなど）を追加する場合は、設定ファイルを1か所編集するだけです。

### 1. チャンネル ID を確認する

Slack でチャンネルを右クリック →「チャンネル詳細を表示」→ 最下部に表示される `C` から始まる ID をコピーする。

### 2. 設定ファイルにエントリを追加する

`src/config/slackChannels.ts` を開き、`slackChannelConfigs` にエントリを追加する。

```ts
export const slackChannelConfigs: Record<string, SlackChannelConfig> = {
  C0AMTMFKPPD: {
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/kicho-ai",
  },
  // ↓ 追加例
  C1XXXXXXXXX: {
    type: "codex",
    projectRoot: "/path/to/your/project",
  },
};
```

現在サポートしているタイプ：

| type | 挙動 |
|---|---|
| `codex` | メッセージを受け取り、指定した `projectRoot` で Codex を呼び出して返信する。Slack スレッドと Codex スレッドは自動的に対応付けられる。 |

### 3. サーバーを再起動する

設定ファイルはサーバー起動時に読み込まれるため、再起動が必要。

```bash
npm run dev:7071
```

### デフォルトチャンネルの挙動

`slackChannelConfigs` に登録されていないチャンネルでは、ボットへの `@メンション` のみ AI が返信する（Codex は使用しない）。

---

## OCR 処理 (minOCR 連携)

Outlook / Slack / Teams 経由で受信した添付ファイル (`*_attachments` テーブル) を、バックグラウンドワーカーが順次 [minOCR](https://app.minocr.com) に投げて、OCR 結果と構造化抽出結果を `ocr_results` テーブルに保存します。

### 仕組み

```
添付保存時に enqueuePendingOcrResult() で ocr_results に pending 行を作成
        │
        ▼
OCR_ENABLED=true なら起動時にポーリングワーカが立ち上がる
（src/index.ts: setInterval(processOcrQueue, OCR_POLL_INTERVAL_MS)）
        │
        ▼
pending 行を取り出し → minOCR /api/v1/ocr/run に file + presetId で POST
        │
        ▼
レスポンスを ocr_results.result に JSON 文字列として保存
formattedResults[].result.rows[] から documentType / summary を抽出して
それぞれ ocr_results.document_type / ocr_results.summary に保存
        │
        ▼
失敗時は retry_count を加算し、OCR_MAX_RETRIES に達したら status=failed で停止
```

実装箇所:

- ワーカ: [src/lib/ocr/processQueue.ts](/Users/rhyizm/Repos/chatapp-gateway/src/lib/ocr/processQueue.ts)
- minOCR クライアント: [src/lib/ocr/client.ts](/Users/rhyizm/Repos/chatapp-gateway/src/lib/ocr/client.ts)
- DB アクセス: [src/lib/db/ocrResults.ts](/Users/rhyizm/Repos/chatapp-gateway/src/lib/db/ocrResults.ts)
- スキーマ: `ocr_results` ([src/lib/db/schema.ts](/Users/rhyizm/Repos/chatapp-gateway/src/lib/db/schema.ts))

### 必要な環境変数

| 変数 | 必須 | 既定値 | 用途 |
|---|---|---|---|
| `MINOCR_API_KEY` | ✅ | — | minOCR API の Bearer 認証キー |
| `MINOCR_PRESET_ID` | ✅ | — | minOCR 側で作成済みの抽出プリセット ID。**未設定だと添付がキューに登録されない**（`enqueuePendingOcrResult` が no-op で抜ける） |
| `OCR_ENABLED` | 任意 | `false` | `"true"` で起動時にバックグラウンドワーカを立ち上げる。それ以外の値ではワーカは動かず、`pending` 行が蓄積するだけになる |
| `OCR_POLL_INTERVAL_MS` | 任意 | `60000` | ワーカのポーリング間隔 (ms) |
| `OCR_MAX_RETRIES` | 任意 | `3` | minOCR 呼び出し失敗時の最大リトライ回数。超えると `status=failed` で停止 |

### `documentType` / `summary` の抽出仕様

minOCR のレスポンス `formattedResults[].result.rows[]` を全て走査し、`documentType` キーを持つ行と `summary` キーを持つ行をそれぞれ最初に見つかった値を採用します（フォーマッタの順序非依存）。

- `documentType` は `.toLowerCase()` で正規化し、`invoice` / `receipt` / `other` のいずれかにマッチした場合のみ保存。それ以外の値や未取得時は `null`
- `summary` は文字列ならそのまま保存、未取得時は `null`

minOCR プリセットのフォーマッタ定義に `documentType` / `summary` を含めていないと、両カラムは常に `null` になります。

---

## 開発

```bash
# 開発サーバー起動
npm run dev:7071

# ビルド
npm run build

# DB マイグレーション生成
npm run drizzle:generate

# DB マイグレーション適用
npm run drizzle:migrate
```
