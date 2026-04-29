# Outlook 接続手順

Microsoft 365 メールボックスの新着メールを `POST /api/outlook` で受け、本体と添付ファイルを取得して DB / ローカル FS に保存します。Microsoft Graph の **Change Notification (webhook)** を使います。

監視対象ユーザーは DB の `outlook_subscriptions` テーブルで管理し、登録・更新・削除は管理 API (`/api/admin/outlook/subscriptions`) 経由で行います。

## 0. 用意するもの

- Azure Portal にアクセスできるアカウント
- Microsoft Entra ID の App registration を作成/更新できる権限（テナント管理者の同意が必要）
- 監視対象の Microsoft 365 メールボックス（ユーザーアカウント）
- この gateway を外部から呼べる public HTTPS URL（Microsoft Graph が validation token を投げるため、ローカル開発時は ngrok / Cloudflare Tunnel など）

公開 URL を以降の例では次のように表します。

```text
https://example.ngrok-free.app
```

Outlook 通知 endpoint は次です。

```text
https://example.ngrok-free.app/api/outlook
```

> **Teams をすでに設定済みの場合**: 同じ Entra app registration / 同じ env (`MicrosoftAppId` / `MicrosoftAppPassword` / `MicrosoftAppTenantId`) を共有できます。3〜5 をスキップして 6 から読んでください。ただし `Mail.Read` の **Application permission**（Teams 用の delegated とは別物）は別途追加が必要です。

## 1. クイックスタート

```bash
# 1. DB マイグレーション（outlook_messages / outlook_attachments / outlook_subscriptions を作成）
npm run drizzle:migrate

# 2. local.settings.json に Azure 認証情報 + Outlook 用 env を追加
#    (詳細は「環境変数」を参照)

# 3. サーバ起動（Graph からの validation コールバックを受けるため、サブスク登録より先に起動する）
npm run dev:7071

# 4. 初回サブスクリプションを管理 API 経由で登録
curl -X POST https://example.ngrok-free.app/api/admin/outlook/subscriptions \
  -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  -H "Content-Type: application/json" \
  -d '{ "userId": "alice@contoso.com", "folder": "inbox" }'

# 5. 失効を防ぐため、外部スケジューラから 6h ごとに /renew を叩く設定を入れる
#    (詳細は「サブスクリプション延長 (cron)」を参照)
```

Azure 側のアプリ登録と Graph API 許可がまだなら、先に「2. Microsoft Entra app registration を作成する」以降を済ませてから上を実行してください。

## 2. Microsoft Entra app registration を作成する

> Teams 設定で同じ app を使う場合はこのステップをスキップ。

Azure Portal で作業します。

1. 検索欄で `Microsoft Entra ID` を開く
2. 左メニュー `App registrations` → `New registration`
3. 名前を入力し（例: `chatapp-gateway-outlook`）`Register`
4. 表示された `Application (client) ID` を控える → env `MicrosoftAppId`
5. 同画面の `Directory (tenant) ID` を控える → env `MicrosoftAppTenantId`

## 3. クライアントシークレットを発行する

> Teams 設定で同じ app を使う場合はスキップ。

1. 左メニュー `Certificates & secrets` を開く
2. `New client secret` をクリックする
3. 説明と有効期限を入れて `Add`
4. 表示された `Value` を控える → env `MicrosoftAppPassword`（**この画面を閉じると再表示できません**）

歴史的経緯により `MicrosoftAppPassword` という名前ですが、実体は **client secret value** です（Bot Framework の慣例命名）。

## 4. Microsoft Graph の Application permission を付与する

1. 左メニュー `API permissions` を開く
2. `Add a permission` → `Microsoft Graph` → **`Application permissions`**（**Delegated ではない**）
3. 次の権限を追加する

| 権限 | 用途 |
|---|---|
| `Mail.Read` | メッセージ本体・添付の取得 |
| `MailboxSettings.Read` | （任意）メールボックス設定の参照 |

4. `Grant admin consent for <tenant>` をクリックする（テナント管理者権限が必要）
5. すべての権限が `Granted` になっていることを確認する

> **最小権限化を強く推奨**: 単一メールボックスのみ監視するなら、テナント全体ではなく **Application Access Policy** で対象メールボックスをホワイトリスト化してください。
>
> ```powershell
> New-ApplicationAccessPolicy -AppId <MicrosoftAppId> `
>   -PolicyScopeGroupId mail-monitor@contoso.com `
>   -AccessRight RestrictAccess `
>   -Description "chatapp-gateway scoped mailbox access"
> ```

## 5. 環境変数を設定する

`local.settings.json` の `Values` に次を追加します。

```json
{
  "Values": {
    "MicrosoftAppTenantId": "<tenant id>",
    "MicrosoftAppId": "<Entra app client id>",
    "MicrosoftAppPassword": "<client secret value>",
    "OUTLOOK_NOTIFICATION_URL": "https://example.ngrok-free.app/api/outlook",
    "CHATAPP_GATEWAY_APIKEY": "<管理 API 保護用の自前 API キー>"
  }
}
```

| 変数 | 用途 |
|---|---|
| `MicrosoftAppTenantId` / `MicrosoftAppId` / `MicrosoftAppPassword` | Microsoft Graph のアプリ専用トークン取得（Teams Bot と同じ Entra app を共有） |
| `OUTLOOK_NOTIFICATION_URL` | 管理 API 経由でサブスクを作るときの既定 `notificationUrl`。リクエスト body で個別指定すれば上書き可 |
| `CHATAPP_GATEWAY_APIKEY` | このアプリ自身の管理 API を保護する自前 API キー。`/api/admin/*` 全般の `X-API-Key` ヘッダで照合する。**Azure 由来の secret ではなく、`uuidgen` 等で任意に生成した文字列**。未設定なら管理 API は 503 を返す |

実装は [src/lib/graphClient.ts](../src/lib/graphClient.ts) と [src/routes/outlook.ts](../src/routes/outlook.ts)。

## 6. サブスクリプションを管理 API で登録する

このリポジトリは `/api/admin/outlook/subscriptions` に Graph subscription をラップした管理 API を持っています。Graph を直接叩く必要はありません。

### 認証

すべての管理 API は `X-API-Key` ヘッダで `CHATAPP_GATEWAY_APIKEY` と一致確認します。env 未設定だと 503、ヘッダ不一致だと 401 を返します。`uuidgen` 等で任意に生成して env に入れます。

### 監視ユーザーを 1 人追加する

```bash
curl -X POST https://example.ngrok-free.app/api/admin/outlook/subscriptions \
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
| `folder` | `"inbox"`（既定）/ `"all"`（全フォルダ） |
| `notificationUrl` | 任意。省略時は env `OUTLOOK_NOTIFICATION_URL` を採用 |

サーバ側は `clientState` を行ごとに自動生成（UUID）し、Graph と DB に格納します。

レスポンス例:

```json
{
  "subscriptionId": "0fc0df91-...",
  "userId": "alice@contoso.com",
  "resource": "users/alice@contoso.com/mailFolders('Inbox')/messages",
  "expirationDateTime": "2026-04-30T18:00:00.000Z"
}
```

### 一覧 / 削除 / 再作成

```bash
# 一覧（filter: ?userId=, ?status=active|expired|failed）
curl -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  https://example.ngrok-free.app/api/admin/outlook/subscriptions

# 削除（Graph DELETE + 台帳削除を一括）
curl -X DELETE -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  https://example.ngrok-free.app/api/admin/outlook/subscriptions/<subscriptionId>

# 失効した行を作り直す（同じ userId / resource / notificationUrl で再 POST）
curl -X POST -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  https://example.ngrok-free.app/api/admin/outlook/subscriptions/<oldSubscriptionId>/recreate
```

## 7. サブスクリプション延長 (cron)

`messages` リソースのサブスクは **最大 4230 分（約 70 時間）** で失効するため、定期的に延長する必要があります。`/renew` エンドポイントが「失効まで window 時間以内のものを Graph に PATCH + 台帳更新」を一括で行います。

```bash
# 失効まで <24h のものを延長（既定）
curl -X POST -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  "https://example.ngrok-free.app/api/admin/outlook/subscriptions/renew"

# window 時間を変えたい場合（1〜48 の範囲）
curl -X POST -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  "https://example.ngrok-free.app/api/admin/outlook/subscriptions/renew?windowHours=12"
```

戻り値は `{ examined, succeeded, failed, results: [...] }`。失敗したサブスクは `status` が `expired`（404 / 410）または `failed`（その他）に書き換わり、`/recreate` で復旧できます。

**外部スケジューラから 6 時間ごとに叩く運用**を推奨します。

### GitHub Actions

`.github/workflows/outlook-renew.yml`:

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

### Azure Functions Timer trigger

同じ Function App 内に置けば、`CHATAPP_GATEWAY_APIKEY` を共有でき、内部 URL で叩けます。

```json
{
  "bindings": [
    { "name": "timer", "type": "timerTrigger", "direction": "in", "schedule": "0 0 */6 * * *" }
  ]
}
```

### Linux サーバ常駐運用 (cron)

```cron
0 */6 * * * curl -fsS -X POST -H "X-API-Key: ${CHATAPP_GATEWAY_APIKEY}" \
  https://example.ngrok-free.app/api/admin/outlook/subscriptions/renew >/dev/null
```

注意点:

- `notificationUrl` は管理 API 経由で固定されるため、env `OUTLOOK_NOTIFICATION_URL` を変えるだけでは既存サブスクは動きません。**env を変えたら一旦 DELETE → 再 POST するか、`/recreate` を叩く**必要があります
- 作成時に Graph が `validationToken` 付きで `notificationUrl` を叩いてくるので、**サーバーが起動している状態**で実行してください
- 複数インスタンスで同時に `/renew` を叩くと PATCH が二重発行される → スケジューラは 1 系統に統一

## 8. 処理フロー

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

- ルータ: [src/routes/outlook.ts](../src/routes/outlook.ts)
- 管理ルータ: [src/routes/admin/outlook.ts](../src/routes/admin/outlook.ts)
- Graph クライアント: [src/lib/graphClient.ts](../src/lib/graphClient.ts)
- DB 永続化: [src/lib/db/outlookMessages.ts](../src/lib/db/outlookMessages.ts) / [src/lib/db/outlookSubscriptions.ts](../src/lib/db/outlookSubscriptions.ts)
- スキーマ: `outlook_messages` / `outlook_attachments` / `outlook_subscriptions` ([src/lib/db/schema.ts](../src/lib/db/schema.ts))

## 9. 動作確認する

1. 監視対象メールボックスにテストメールを送る
2. サーバーログに通知到達と保存ログが出ることを確認する
3. DB を確認する

```bash
sqlite3 data/app.db "SELECT id, subject, from_address, received_date_time FROM outlook_messages ORDER BY received_date_time DESC LIMIT 5;"
```

4. 添付があれば次でメタを確認する

```bash
sqlite3 data/app.db "SELECT message_id, name, size, file_path FROM outlook_attachments ORDER BY id DESC LIMIT 10;"
```

ファイル本体は `attachments/{conversationId}/{name}` に保存されています。

## 10. サブスクリプションの状態を直接確認する

管理 API 経由でうまく行かないときに DB を直接見る:

```bash
sqlite3 data/app.db "SELECT subscription_id, user_id, status, expiration_date_time, last_error FROM outlook_subscriptions;"
```

`status` が `failed` / `expired` の行は `/recreate` で作り直せます。`last_error` に直近の失敗メッセージが残ります。

## よくある詰まりどころ

- `API permissions` で `Delegated` を選んでしまっている（client credentials flow には `Application` が必要）
- 管理者の同意 (`Grant admin consent`) を押し忘れている
- `notificationUrl` がローカルアドレスのまま（公開 HTTPS が必要 → ngrok / Azure Functions 等）
- `CHATAPP_GATEWAY_APIKEY` 未設定で管理 API が 503 を返す
- 通知が届いているのに保存されない → `outlook_subscriptions` に該当 `subscriptionId` が無い（DB を直接確認）か、`clientState` がずれている（[src/routes/outlook.ts](../src/routes/outlook.ts) のログを確認）
- `expirationDateTime` を過ぎてサブスクが失効 → 更新ジョブが動いているか確認、必要なら `/recreate`
- `userId` をメールアドレスのエイリアスで登録した（UPN または GUID を指定）
- 複数インスタンスで同時に `/renew` を叩くと PATCH が二重発行される → スケジューラは 1 系統に統一
