# Outlook subscription 更新・復旧手順

Outlook の新着メール通知は Microsoft Graph の subscription に依存しています。
Graph subscription は期限付きなので、期限切れになると `POST /api/outlook` に通知が届かなくなります。

このドキュメントでは、既存 subscription の確認、更新、期限切れ時の再作成手順をまとめます。
初回接続手順は [Outlook.md](./Outlook.md) を参照してください。

以降のコマンド例では、公開 URL を `OUTLOOK_BASE_URL` として扱います。

```bash
export OUTLOOK_BASE_URL="https://example.ngrok-free.app"
```

## 1. まず状態を確認する

管理 API で現在の subscription 一覧を確認します。

```bash
curl -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  "$OUTLOOK_BASE_URL/api/admin/outlook/subscriptions"
```

見るべき項目:

| 項目 | 見方 |
|---|---|
| `expirationDateTime` | 現在時刻より過去なら期限切れ |
| `status` | `active` 以外なら復旧対象 |
| `lastError` | Graph 更新に失敗した理由 |
| `notificationUrl` | 現在の公開 URL と一致しているか |
| `userId` | 監視対象のメールボックスが正しいか |

特定ユーザーだけ確認する場合:

```bash
curl -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  "$OUTLOOK_BASE_URL/api/admin/outlook/subscriptions?userId=alice@contoso.com"
```

失敗中のものだけ確認する場合:

```bash
curl -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  "$OUTLOOK_BASE_URL/api/admin/outlook/subscriptions?status=failed"
```

## 2. 通常更新する

期限が近い active subscription は `/renew` でまとめて延長できます。
デフォルトでは、失効まで 24 時間以内の subscription だけが対象です。

```bash
curl -X POST -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  "$OUTLOOK_BASE_URL/api/admin/outlook/subscriptions/renew"
```

対象 window を変える場合:

```bash
curl -X POST -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  "$OUTLOOK_BASE_URL/api/admin/outlook/subscriptions/renew?windowHours=12"
```

レスポンス例:

```json
{
  "windowHours": 24,
  "examined": 1,
  "succeeded": 1,
  "failed": 0,
  "results": [
    { "subscriptionId": "0fc0df91-...", "ok": true }
  ]
}
```

`failed` が 0 なら更新成功です。
更新後、もう一度一覧を取得して `expirationDateTime` が未来に伸びていることを確認します。

## 3. 期限切れ・失敗した subscription を再作成する

`status` が `expired` または `failed` の場合、通常更新では復旧できないことがあります。
その場合は `/recreate` で Graph subscription を作り直します。

```bash
curl -X POST -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  "$OUTLOOK_BASE_URL/api/admin/outlook/subscriptions/<subscriptionId>/recreate"
```

レスポンスに新しい `subscriptionId` と `expirationDateTime` が返れば復旧成功です。

```json
{
  "oldSubscriptionId": "old-id",
  "subscriptionId": "new-id",
  "userId": "alice@contoso.com",
  "resource": "users/alice@contoso.com/mailFolders('Inbox')/messages",
  "expirationDateTime": "2026-06-29T10:00:00.000Z"
}
```

再作成後は、監視対象メールボックスにテストメールを送って `POST /api/outlook` のログと DB 保存を確認します。

## 4. 公開 URL が変わった場合

ngrok や Cloudflare Tunnel の URL が変わった場合、既存 subscription は古い `notificationUrl` に通知し続けます。
`OUTLOOK_NOTIFICATION_URL` を変更するだけでは既存 subscription には反映されません。

この場合は、古い subscription を削除して作り直します。

```bash
# 古い subscription を削除
curl -X DELETE -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  "$OUTLOOK_BASE_URL/api/admin/outlook/subscriptions/<subscriptionId>"

# 新しい notificationUrl で作成
export OUTLOOK_BASE_URL="https://new-public-url.example"

curl -X POST "$OUTLOOK_BASE_URL/api/admin/outlook/subscriptions" \
  -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  -H "Content-Type: application/json" \
  -d '{
    "userId": "alice@contoso.com",
    "folder": "inbox"
  }'
```

`OUTLOOK_NOTIFICATION_URL` が新しい URL を指している場合、POST body の `notificationUrl` は省略できます。
明示する場合は次のように指定します。

```bash
curl -X POST "$OUTLOOK_BASE_URL/api/admin/outlook/subscriptions" \
  -H "X-API-Key: $CHATAPP_GATEWAY_APIKEY" \
  -H "Content-Type: application/json" \
  -d "{
    \"userId\": \"alice@contoso.com\",
    \"folder\": \"inbox\",
    \"notificationUrl\": \"$OUTLOOK_BASE_URL/api/outlook\"
  }"
```

## 5. Client secret 期限切れの確認

このプロジェクトは client credentials で Graph access token を取得します。
通常の access token は [src/lib/graphClient.ts](../src/lib/graphClient.ts) で自動更新されますが、Entra app の client secret 自体が期限切れになると Graph API を呼べません。

疑うべき症状:

- `/renew` がすべて `failed` になる
- `lastError` に `Token fetch failed` が出る
- Graph のエラーに `invalid_client` や secret 期限切れを示す文言が出る

対応:

1. Azure Portal で Microsoft Entra ID の対象 App registration を開く
2. `Certificates & secrets` で新しい client secret を作成する
3. 表示された secret value を `MicrosoftAppPassword` に設定する
4. アプリを再起動する
5. `/renew` または `/recreate` を再実行する

## 6. 定期更新を設定する

手動更新だけだと再び期限切れになるため、6 時間ごとの定期実行を推奨します。

### GitHub Actions

`.github/workflows/outlook-renew.yml`:

```yaml
name: outlook-renew
on:
  schedule:
    - cron: "0 */6 * * *"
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

必要な GitHub Secrets:

| Secret | 値 |
|---|---|
| `CHATAPP_GATEWAY_APIKEY` | サーバー側の `CHATAPP_GATEWAY_APIKEY` と同じ値 |
| `OUTLOOK_BASE_URL` | `https://example.ngrok-free.app` のようなベース URL |

### cron

```cron
0 */6 * * * curl -fsS -X POST -H "X-API-Key: ${CHATAPP_GATEWAY_APIKEY}" \
  ${OUTLOOK_BASE_URL}/api/admin/outlook/subscriptions/renew >/dev/null
```

## 7. 復旧後の確認

復旧後は次の順で確認します。

1. subscription 一覧で `status` が `active` になっている
2. `expirationDateTime` が未来時刻になっている
3. `notificationUrl` が現在の公開 URL を指している
4. 監視メールボックスにテストメールを送る
5. サーバーログに `[/api/outlook] 件名:` が出る
6. `outlook_messages` と `outlook_attachments` に保存される

`/api/outlook` にログが出ない場合は、Graph から webhook が届いていません。
この場合は subscription の期限、`notificationUrl`、公開 URL の疎通を優先して確認してください。

`/api/outlook` には届いているが保存されない場合は、Graph から本文・添付取得に失敗しています。
この場合は `MicrosoftAppTenantId`、`MicrosoftAppId`、`MicrosoftAppPassword`、`Mail.Read` Application permission、admin consent を確認してください。
