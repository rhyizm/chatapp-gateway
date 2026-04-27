# chatapp-gateway

LINE / Slack / Mail の Webhook を受け取り、AI エージェントに処理を委譲するゲートウェイサーバー。

## エンドポイント

| パス | 説明 |
|---|---|
| `POST /api/line` | LINE Webhook |
| `POST /api/mail` | Microsoft Graph メール通知 |
| `POST /api/slack` | Slack Events API |
| `POST /api/teams` | Microsoft Teams / Azure Bot message endpoint |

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

`infra/azure` の一括デプロイ手順は [infra/azure/README.md](/Users/rhyizm/Repos/chatapp-gateway/infra/azure/README.md)、Teams manifest と詳細セットアップは [teams/README.md](/Users/rhyizm/Repos/chatapp-gateway/teams/README.md) にあります。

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
