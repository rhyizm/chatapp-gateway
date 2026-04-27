# Teams Agent 接続手順

この手順は、このリポジトリの `/api/teams` endpoint を Microsoft Teams に接続するためのものです。

この実装で行うこと:

- Teams のチャンネルメッセージを `/api/teams` で受ける
- RSC `ChannelMessage.Read.Group` により、Bot が mention されていない投稿も保存する
- Bot が mention されたときだけ返信する
- 発話ユーザーの delegated token で Microsoft 365 Copilot Retrieval API を呼ぶ
- Retrieval API の結果と保存済み Teams 会話履歴を使って回答する

## 0. 用意するもの

作業前に次を用意します。

- Azure Portal にアクセスできるアカウント
- Microsoft Entra ID の App registration を作成/更新できる権限
- Azure Bot を作成/更新できる権限
- Teams にカスタムアプリをアップロードできる権限
- この gateway を外部から呼べる public HTTPS URL

ローカルで試す場合は、Dev Tunnels、ngrok、Cloudflare Tunnel などで `localhost:7071` を HTTPS 公開してください。

以降の例では、公開 URL を次のように表します。

```text
https://example.ngrok-free.app
```

この場合、Teams endpoint は次です。

```text
https://example.ngrok-free.app/api/teams
```

## 1. DB migration を適用する

ローカルまたはデプロイ先で、まず DB migration を適用します。

```sh
pnpm drizzle:migrate
```

この migration で作成される主なテーブル:

- `teams_messages`
- `teams_attachments`
- `teams_conversation_refs`

## 2. gateway を起動する

ローカルで起動する場合:

```sh
npm run dev:7071
```

ローカル endpoint:

```text
http://localhost:7071/api/teams
```

Teams からは public HTTPS URL を設定する必要があります。トンネルを使う場合は、トンネル側の URL を Azure Bot の messaging endpoint に設定します。

## 3. Microsoft Entra app registration を作成する

Azure Portal で作業します。

1. Azure Portal を開く
2. 左上の検索欄で `Microsoft Entra ID` を検索して開く
3. 左メニューで `App registrations` を開く
4. `New registration` をクリックする
5. 次のように入力する

```text
Name: chatapp-gateway-teams-agent
Supported account types: Accounts in this organizational directory only
Redirect URI: 空のままでよい
```

6. `Register` をクリックする
7. 作成後の `Overview` 画面で次を控える

```text
Application (client) ID -> MicrosoftAppId
Directory (tenant) ID   -> MicrosoftAppTenantId
```

## 4. Entra app に client secret を作成する

同じ App registration の画面で作業します。

1. 左メニューで `Certificates & secrets` を開く
2. `Client secrets` タブを開く
3. `New client secret` をクリックする
4. 次のように入力する

```text
Description: chatapp-gateway local/dev
Expires: 運用方針に合わせて選択
```

5. `Add` をクリックする
6. 表示された `Value` をすぐ控える

控えた secret value を `MicrosoftAppPassword` に設定します。

注意: `Secret ID` ではなく `Value` を使います。画面を閉じると `Value` は再表示できません。

## 5. Retrieval API 用の Graph delegated permission を追加する

同じ App registration の画面で作業します。

1. 左メニューで `API permissions` を開く
2. `Add a permission` をクリックする
3. `Microsoft Graph` を選ぶ
4. `Delegated permissions` を選ぶ
5. 検索欄で次を検索して追加する

```text
Files.Read.All
Sites.Read.All
```

Copilot connectors も Retrieval 対象にする場合は、追加で次も入れます。

```text
ExternalItem.Read.All
```

6. `Add permissions` をクリックする
7. 必要であれば `Grant admin consent for <tenant>` をクリックする

Retrieval API は発話ユーザーの delegated permission で呼びます。アプリケーション権限だけではこの実装の Retrieval 呼び出しには使いません。

## 6. Azure Bot を作成する

Azure Portal で作業します。

1. Azure Portal の検索欄で `Azure Bot` を検索する
2. `Azure Bot` を開く
3. `Create` をクリックする
4. 次のように入力する

```text
Bot handle: chatapp-gateway-teams-agent
Subscription: 使用する subscription
Resource group: 使用する resource group
Pricing tier: 運用方針に合わせて選択
Microsoft App ID: User-assigned managed identity ではなく、既存 app registration を使う構成を選ぶ
App ID: 3 で控えた Application (client) ID
```

Azure Portal の UI によっては、作成後に `Configuration` 画面で App ID を紐づける形式になります。その場合は、作成後に次の手順で確認してください。

## 7. Azure Bot の messaging endpoint を設定する

Azure Portal で、作成した Azure Bot リソースを開きます。

1. 左メニューで `Configuration` を開く
2. `Messaging endpoint` に次を入力する

```text
https://<public-domain>/api/teams
```

例:

```text
https://example.ngrok-free.app/api/teams
```

3. `Microsoft App ID` が Entra app の Application client ID と一致していることを確認する
4. `Apply` または `Save` をクリックする

この endpoint に Teams から Bot Framework Activity が送られます。この実装では [src/routes/teams.ts](/Users/rhyizm/Repos/chatapp-gateway/src/routes/teams.ts) が受けます。

## 8. Azure Bot で Teams channel を有効化する

同じ Azure Bot リソースで作業します。

1. 左メニューで `Channels` を開く
2. `Microsoft Teams` をクリックする
3. 利用条件が表示された場合は確認して承認する
4. `Apply` または `Save` をクリックする

`Channels` 一覧に Microsoft Teams が表示されれば有効化されています。

## 9. Azure Bot の OAuth connection を作成する

同じ Azure Bot リソースで作業します。

1. 左メニューで `Settings` または `Configuration` を開く
2. `OAuth Connection Settings` を探す
3. `Add Setting` をクリックする
4. 次のように入力する

```text
Name: Microsoft365
Service Provider: Azure Active Directory v2
Client id: 3 で控えた Application (client) ID
Client secret: 4 で作成した client secret の Value
Tenant ID: 3 で控えた Directory (tenant) ID
Token Exchange URL: 空、または api://<public-domain>/<MicrosoftAppId>
Scopes: openid profile offline_access Files.Read.All Sites.Read.All
```

Copilot connectors も使う場合は `Scopes` に次も追加します。

```text
ExternalItem.Read.All
```

5. `Save` をクリックする
6. 保存後、`Test Connection` が表示される場合は実行する
7. Microsoft サインイン画面が開き、同意後に token が取れることを確認する

この実装のデフォルト connection name は `Microsoft365` です。別名にした場合は、環境変数 `TEAMS_OAUTH_CONNECTION_NAME` に同じ名前を設定してください。

```text
TEAMS_OAUTH_CONNECTION_NAME=Microsoft365
```

### OAuth connection の token について

OAuth connection が Microsoft Graph access token を返す場合、この実装はその token をそのまま Retrieval API に使います。

OAuth connection が `api://...` audience の token を返す構成の場合、この実装は OBO flow で Graph token に交換します。その場合は次の環境変数を使います。

```text
TEAMS_GRAPH_OBO_SCOPES=https://graph.microsoft.com/.default
```

通常は、まず OAuth connection の `Scopes` に Graph delegated permission を直接指定する構成から試してください。

## 10. 環境変数を設定する

`local.settings.json` の `Values`、またはデプロイ先の環境変数に設定します。

```text
MicrosoftAppId=<Application client ID>
MicrosoftAppPassword=<client secret Value>
MicrosoftAppTenantId=<Directory tenant ID>
TEAMS_OAUTH_CONNECTION_NAME=Microsoft365
TEAMS_GRAPH_OBO_SCOPES=https://graph.microsoft.com/.default
TEAMS_RETRIEVAL_MAX_RESULTS=10
TEAMS_AGENT_MODEL=gpt-5-mini
```

この実装は fallback として次も参照します。

```text
TEAMS_BOT_ID
TEAMS_BOT_PASSWORD
TEAMS_BOT_TENANT_ID
AZURE_CLIENT_ID
AZURE_CLIENT_SECRET
AZURE_TENANT_ID
```

ただし混乱を避けるため、Teams Bot 用には `MicrosoftAppId`, `MicrosoftAppPassword`, `MicrosoftAppTenantId` を明示することを推奨します。

## 11. Teams app manifest を用意する

`infra/azure/deploy.sh` を使った場合、placeholder 済みの manifest が生成されています。

```text
teams/generated/manifest.json
```

通常はこの生成済み manifest を使ってください。

手動で編集する場合の雛形は次です。

```text
teams/manifest.template.json
```

手動編集時は以下の placeholder を置き換えます。

```text
${{TEAMS_APP_ID}}       Teams app package ID。新しい GUID を入れる
${{MICROSOFT_APP_ID}}   Entra app の Application client ID
${{BOT_DOMAIN}}         public domain。https:// は付けない
```

例:

```json
{
  "id": "11111111-2222-3333-4444-555555555555",
  "bots": [
    {
      "botId": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      "scopes": ["team", "personal"]
    }
  ],
  "webApplicationInfo": {
    "id": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    "resource": "api://example.ngrok-free.app/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
  },
  "validDomains": ["example.ngrok-free.app"]
}
```

重要な設定:

```json
"scopes": ["team", "personal"]
```

- `team`: チャンネルにインストールするため
- `personal`: ユーザー認可を personal chat で行うため

RSC permission は消さないでください。

```json
"authorization": {
  "permissions": {
    "resourceSpecific": [
      {
        "name": "ChannelMessage.Read.Group",
        "type": "Application"
      }
    ]
  }
}
```

これにより、アプリをインストールした team のチャンネル投稿を mention なしで受け取れるようになります。

## 12. Teams app package を作る

Teams にアップロードする zip を作ります。

zip に含めるもの:

```text
manifest.json
color.png
outline.png
```

manifest は `teams/generated/manifest.json` を使います。別途、Teams manifest の要件に合わせて icon 画像を用意してください。

例:

```text
teams/generated/package/manifest.json
teams/generated/package/color.png
teams/generated/package/outline.png
```

`deploy.sh` は `teams/icons/color.png` と `teams/icons/outline.png` が存在する場合、上の `teams/generated/package/` へコピーし、`teams/generated/teams-app.zip` も作成します。

zip を手動で作る場合は、`teams/generated/package` フォルダの中身を zip にします。フォルダ自体を zip に入れるのではなく、zip の直下に `manifest.json`, `color.png`, `outline.png` が来るようにしてください。

## 13. Teams Developer Portal に app を登録する

Teams クライアントで作業します。

1. Teams を開く
2. 左メニューの `Apps` を開く
3. `Developer Portal` を検索して開く
4. `Apps` を開く
5. `Import app` をクリックする
6. 12 で作った zip を選択する
7. エラーが出た場合は manifest の placeholder、domain、icon を修正する

Developer Portal で手動入力する場合は、次を設定します。

- App ID: `TEAMS_APP_ID`
- Bot ID: `MicrosoftAppId`
- Bot scopes: `Team`, `Personal`
- Valid domains: public domain
- RSC permission: `ChannelMessage.Read.Group`

## 14. Teams に app をインストールする

Developer Portal または Teams の Apps 画面で作業します。

1. 登録した app を開く
2. `Preview in Teams` または `Add` をクリックする
3. `Add to a team` を選ぶ
4. 対象の team を選ぶ
5. 対象 channel を選ぶ
6. RSC permission の承認画面が出たら承認する

インストール後、対象 team/channel の通常メッセージが `/api/teams` に届くようになります。

## 15. ユーザーが personal chat でサインインする

Retrieval API は発話ユーザーの delegated token で呼びます。そのため、チャンネルで質問するユーザーは一度サインインする必要があります。

1. Teams でこの app を personal app として開く
2. Bot に任意のメッセージを送る
3. サインインカードが表示されたら `Sign in` をクリックする
4. Microsoft 365 アカウントでサインインする
5. 権限同意画面が出たら同意する
6. Teams に戻る

サインイン完了後、Bot は次のようなメッセージを返します。

```text
サインインが完了しました。チャンネルで再度依頼してください。
```

## 16. チャンネルで動作確認する

まず、Bot を mention せず通常メッセージを投稿します。

期待される動作:

- Bot は返信しない
- `teams_messages` に投稿が保存される

次に、Bot を mention して質問します。

例:

```text
@ChatApp Gateway Agent このプロジェクトの最新資料を踏まえて要点をまとめて
```

期待される動作:

- 投稿が `teams_messages` に保存される
- 保存済みの Teams スレッド/チャンネル文脈を読む
- 発話ユーザーの delegated token で Retrieval API を呼ぶ
- Microsoft 365 の検索結果を踏まえて返信する
- Bot の返信も `teams_messages` に保存される

## 17. チャンネルごとの挙動を設定する

設定ファイル:

```text
src/config/teamsChannels.ts
```

例:

```ts
export const teamsChannelConfigs = {
  "19:example@thread.tacv2": {
    triggerOn: "mention",
    retrievalDataSources: ["sharePoint", "oneDriveBusiness"],
  },
};
```

`triggerOn`:

- `mention`: mention されたときだけ返信する
- `all`: すべての投稿に返信する

通常は `mention` を使ってください。`all` は専用チャンネル以外では返信が多くなりすぎます。

`retrievalDataSources`:

- `sharePoint`
- `oneDriveBusiness`
- `externalItem`

`externalItem` を使う場合は、Entra app に `ExternalItem.Read.All` を追加してください。

## トラブルシュート

### `Teams integration not configured` が返る

次の環境変数が設定されていません。

```text
MicrosoftAppId
MicrosoftAppPassword
MicrosoftAppTenantId
```

ローカルの場合は `local.settings.json` の `Values` に入っているか確認してください。

### `401 authorization header not found` が返る

Teams / Azure Bot から Bot Framework Activity として呼ばれていない可能性があります。

確認する場所:

1. Azure Portal
2. Azure Bot リソース
3. `Configuration`
4. `Messaging endpoint`

ここが次になっているか確認します。

```text
https://<public-domain>/api/teams
```

また、Azure Bot の `Channels` で Microsoft Teams が有効になっているか確認してください。

### app を team に追加してもメッセージが保存されない

確認する場所:

1. Teams Developer Portal
2. 対象 app
3. Manifest / Permissions
4. RSC permission

次が入っているか確認します。

```text
ChannelMessage.Read.Group
Application
```

また、team へのインストール時に RSC permission を承認したか確認してください。

### Bot が返信しない

通常設定では、Bot は mention されたときだけ返信します。

確認すること:

- Bot を `@ChatApp Gateway Agent` のように mention しているか
- `src/config/teamsChannels.ts` で対象 channel が `triggerOn: "mention"` になっていないか
- gateway のログに Retrieval API エラーが出ていないか

### サインインカードが何度も表示される

確認する場所:

1. Azure Portal
2. Azure Bot リソース
3. `OAuth Connection Settings`

確認する項目:

- connection name が `TEAMS_OAUTH_CONNECTION_NAME` と一致しているか
- client ID が Entra app の Application client ID と一致しているか
- client secret が `Secret ID` ではなく `Value` になっているか
- scopes に `Files.Read.All` と `Sites.Read.All` が入っているか

### Retrieval API が 403 を返す

確認する場所:

1. Azure Portal
2. Microsoft Entra ID
3. App registrations
4. 対象 app
5. `API permissions`

確認する項目:

- `Files.Read.All` が delegated permission として入っているか
- `Sites.Read.All` が delegated permission として入っているか
- 必要に応じて admin consent 済みか
- 発話ユーザーが対象 SharePoint / OneDrive ファイルにアクセスできるか
- Retrieval API を利用できる Microsoft 365 Copilot ライセンスまたは利用条件を満たしているか

### manifest upload で validDomains エラーが出る

`validDomains` には `https://` を含めません。

正:

```json
"validDomains": ["example.ngrok-free.app"]
```

誤:

```json
"validDomains": ["https://example.ngrok-free.app"]
```

`webApplicationInfo.resource` では `api://` を使います。

```json
"resource": "api://example.ngrok-free.app/<MicrosoftAppId>"
```
