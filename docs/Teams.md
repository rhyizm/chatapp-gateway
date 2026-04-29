# Teams 接続手順

Microsoft Teams の Activity を `POST /api/teams` で受け、Bot Framework 経由で AI エージェントに委譲します。RSC `ChannelMessage.Read.Group` により、ボットが mention されていない投稿も保存し、mention されたときだけ返信する構成です。

この実装で行うこと:

- Teams のチャンネルメッセージを `/api/teams` で受ける
- RSC `ChannelMessage.Read.Group` により、Bot が mention されていない投稿も保存する
- Bot が mention されたときだけ返信する
- 発話ユーザーの delegated token で Microsoft 365 Copilot Retrieval API を呼ぶ
- Retrieval API の結果と保存済み Teams 会話履歴を使って回答する

## 0. 用意するもの

- Azure Portal にアクセスできるアカウント
- Microsoft Entra ID の App registration を作成/更新できる権限
- Azure Bot を作成/更新できる権限
- Teams にカスタムアプリをアップロードできる権限
- この gateway を外部から呼べる public HTTPS URL

ローカルで試す場合は、Dev Tunnels、ngrok、Cloudflare Tunnel などで `localhost:7071` を HTTPS 公開してください。

公開 URL を以降の例では次のように表します。

```text
https://example.ngrok-free.app
```

Teams endpoint は次です。

```text
https://example.ngrok-free.app/api/teams
```

## 1. DB migration を適用する

ローカルまたはデプロイ先で、まず DB migration を適用します。

```bash
npm run drizzle:migrate
```

この migration で作成される主なテーブル:

- `teams_messages`
- `teams_attachments`
- `teams_conversation_refs`

## 2. gateway を起動する

ローカルで起動する場合:

```bash
npm run dev:7071
```

ローカル endpoint:

```text
http://localhost:7071/api/teams
```

Teams からは public HTTPS URL が必要です。トンネルを使う場合は、トンネル側の URL を Azure Bot の messaging endpoint に設定します。

## セットアップ方式

このリポジトリは Azure 側のセットアップに 2 通りの経路を用意しています。

| 方式 | 内容 | 向いているケース |
|---|---|---|
| **方式 A: `teams/azure/deploy.sh`（推奨）** | Bicep + Azure CLI で Entra app / client secret / Graph 権限宣言 / Azure Bot / Teams channel / OAuth connection / Teams manifest / `teams-app.zip` までを 1 コマンドで作る | 新規にゼロから立てる場合 |
| **方式 B: Azure Portal で手動作成** | 各リソースを Portal から 1 つずつ作る | 既存リソースを再利用する、Portal 操作で挙動を確認したい、bash/Azure CLI が使えない環境 |

どちらの方式でも、最後に必要な手動作業:

- Graph delegated permission の **admin consent**（tenant 設定によっては必要）
- Teams app package の Teams テナントへの **アップロード**
- 対象 team / channel への app **インストール**
- RSC permission の**同意**

以降は方式 A → B の順に説明します。方式 A を使う場合、3〜13 は読み飛ばして 14（Teams へのインストール）から進めてください。

## 方式 A: deploy.sh で一括セットアップする

詳細は [`teams/azure/README.md`](../teams/azure/README.md)。ここでは要点だけ示します。

### A-1. `.env.local` を作成する

```bash
cp teams/azure/.env.example teams/azure/.env.local
```

[`teams/azure/.env.local`](../teams/azure/.env.local) を編集して値を入れます。最低限必要な項目:

```env
AZURE_SUBSCRIPTION_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_RESOURCE_GROUP=rg-chatapp-gateway-dev
AZURE_LOCATION=japaneast

BOT_DOMAIN=example.ngrok-free.app   # https:// は付けない
APP_DISPLAY_NAME=chatapp-gateway-teams-agent-dev
APP_UNIQUE_NAME=chatapp-gateway-teams-agent-dev
BOT_NAME=chatapp-gateway-teams-agent-dev
BOT_DISPLAY_NAME=Chat App Gateway
BOT_SKU=F0
OAUTH_CONNECTION_NAME=Microsoft365
OAUTH_SCOPES=openid profile offline_access Files.Read.All Sites.Read.All
TEAMS_APP_ID=                       # 空ならスクリプトが GUID 生成
INCLUDE_EXTERNAL_ITEM_READ_ALL=false
```

各 env の意味は [`teams/azure/README.md`](../teams/azure/README.md) の「値の意味」参照。

### A-2. アイコンを置く（任意）

`teams/icons/color.png` (192x192) と `teams/icons/outline.png` (32x32) を置いておくと、`deploy.sh` が `teams-app.zip` まで自動で作ります。無くても manifest 単体は生成されます。

### A-3. Azure にログインしてデプロイする

```bash
az login
teams/azure/deploy.sh --env teams/azure/.env.local
```

`deploy.sh` は次を実行します。

1. resource group を作成または確認
2. `01-app-registration.bicep` で Entra app registration + Graph 権限宣言
3. `az ad app credential reset` で client secret を発行
4. `02-bot.bicep` で Azure Bot / Teams channel / OAuth connection を作成
5. `teams/manifest.template.json` を `teams/generated/manifest.json` にレンダリング
6. アイコンが揃っていれば `teams/generated/teams-app.zip` を生成
7. `MicrosoftAppId` / `MicrosoftAppPassword` / `MicrosoftAppTenantId` を画面に出力

> `MicrosoftAppPassword`（client secret）は **このときしか表示されません**。Password Manager / Key Vault に保存してください。

### A-4. 出力された env を `local.settings.json` に入れる

`deploy.sh` 末尾の出力を `local.settings.json` の `Values` に追記します。

```json
{
  "Values": {
    "MicrosoftAppId": "<deploy.sh output>",
    "MicrosoftAppPassword": "<deploy.sh output>",
    "MicrosoftAppTenantId": "<deploy.sh output>",
    "TEAMS_OAUTH_CONNECTION_NAME": "Microsoft365",
    "TEAMS_GRAPH_OBO_SCOPES": "https://graph.microsoft.com/.default"
  }
}
```

### A-5. admin consent を付与する

`deploy.sh` は permission を **宣言** しますが、tenant 設定によっては admin consent が別途必要です。

1. Azure Portal → Microsoft Entra ID → App registrations → `APP_DISPLAY_NAME` の app
2. `API permissions` を開く
3. `Grant admin consent for <tenant>` をクリック

### A-6. 既存の Entra app を流用する場合

Entra app は既存のものを使い、Bot だけ新規作成したい場合は `02-bot.bicep` を直接実行できます。

```bash
az deployment group create \
  --resource-group rg-chatapp-gateway-dev \
  --template-file teams/azure/02-bot.bicep \
  --parameters \
    botName=chatapp-gateway-teams-agent-dev \
    botDisplayName='Chat App Gateway' \
    botDomain=example.ngrok-free.app \
    microsoftAppId=<existing-client-id> \
    microsoftAppTenantId=<tenant-id> \
    microsoftAppPassword=<client-secret-value>
```

A-3 まで終わったら、**3〜13 をスキップして「14. Teams に app をインストールする」へ**進んでください。

---

## 方式 B: Azure Portal で手動セットアップする

以下の 3〜13 は方式 A を使わない場合のフォールバック手順です。方式 A を使ったなら **14** へ進んでください。

## 3. Microsoft Entra app registration を作成する

Azure Portal で作業します。

1. Azure Portal を開く
2. 検索欄で `Microsoft Entra ID` を検索して開く
3. 左メニューで `App registrations` を開く
4. `New registration` をクリックする
5. 次のように入力する

```text
Name: chatapp-gateway-teams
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
4. 説明と有効期限を入れて `Add` をクリックする
5. 表示された `Value` をすぐ控える → env `MicrosoftAppPassword`

注意: `Secret ID` ではなく `Value` を使います。画面を閉じると `Value` は再表示できません。

歴史的経緯により `MicrosoftAppPassword` という名前ですが、実体は **client secret value** です（Bot Framework の慣例命名）。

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

Retrieval API は発話ユーザーの delegated permission で呼びます。アプリケーション権限ではこの実装の Retrieval 呼び出しには使いません。

## 6. Azure Bot を作成する

Azure Portal で作業します。

1. 検索欄で `Azure Bot` を検索する
2. `Create` をクリックする
3. 次のように入力する

```text
Bot handle: chatapp-gateway-teams
Subscription: 使用する subscription
Resource group: 使用する resource group
Pricing tier: 運用方針に合わせて選択
Type of App: Multi Tenant（または Single Tenant）
Creation type: Use existing app registration
App ID: 3 で控えた Application (client) ID
```

4. `Review + create` → `Create` をクリックする

Azure Portal の UI によっては、作成後に `Configuration` 画面で App ID を紐づける形式になります。その場合は、作成後に次の手順で確認してください。

## 7. Azure Bot の messaging endpoint を設定する

Azure Portal で、作成した Azure Bot リソースを開きます。

1. 左メニューで `Configuration` を開く
2. `Messaging endpoint` に次を入力する

```text
https://example.ngrok-free.app/api/teams
```

3. `Microsoft App ID` が Entra app の Application client ID と一致していることを確認する
4. `Apply` をクリックする

この endpoint に Teams から Bot Framework Activity が送られます。実装は [src/routes/teams.ts](../src/routes/teams.ts)。

## 8. Azure Bot で Teams channel を有効化する

同じ Azure Bot リソースで作業します。

1. 左メニューで `Channels` を開く
2. `Microsoft Teams` をクリックする
3. 利用条件が表示された場合は確認して承認する
4. `Apply` をクリックする

`Channels` 一覧に Microsoft Teams が表示されれば有効化されています。

## 9. Azure Bot の OAuth connection を作成する

同じ Azure Bot リソースで作業します。

1. 左メニューで `Configuration` を開く
2. `OAuth Connection Settings` セクションで `Add OAuth Connection Settings` をクリックする
3. 次のように入力する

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

4. `Save` をクリックする
5. 一覧に戻って作成した connection を開き、`Test Connection` を実行する
6. Microsoft サインイン画面が開き、同意後に token が取れることを確認する

この実装のデフォルト connection name は `Microsoft365` です。別名にした場合は env `TEAMS_OAUTH_CONNECTION_NAME` に同じ名前を設定してください。

### OAuth connection の token 形式について

OAuth connection が Microsoft Graph access token を返す場合、この実装はその token をそのまま Retrieval API に使います。

OAuth connection が `api://...` audience の token を返す構成の場合、この実装は OBO flow で Graph token に交換します。その場合は env `TEAMS_GRAPH_OBO_SCOPES` を使います。

通常は、OAuth connection の `Scopes` に Graph delegated permission を直接指定する構成から試してください。

## 10. 環境変数を設定する

`local.settings.json` の `Values`、またはデプロイ先の環境変数に設定します。

```json
{
  "Values": {
    "MicrosoftAppId": "<Application client ID>",
    "MicrosoftAppPassword": "<client secret Value>",
    "MicrosoftAppTenantId": "<Directory tenant ID>",
    "TEAMS_OAUTH_CONNECTION_NAME": "Microsoft365",
    "TEAMS_GRAPH_OBO_SCOPES": "User.Read,Files.Read.All,Sites.Read.All",
    "TEAMS_RETRIEVAL_MAX_RESULTS": "10",
    "TEAMS_AGENT_MODEL": "gpt-5-mini"
  }
}
```

| 変数 | 用途 |
|---|---|
| `MicrosoftAppId` / `MicrosoftAppPassword` / `MicrosoftAppTenantId` | Bot Framework / Teams SDK の認証。同じ Entra app は Microsoft Graph (Outlook 用) でも共有される |
| `TEAMS_OAUTH_CONNECTION_NAME` | Azure Bot の OAuth Connection 名。デフォルト `Microsoft365` |
| `TEAMS_GRAPH_OBO_SCOPES` | OBO flow で Graph token に交換する際の scope |
| `TEAMS_RETRIEVAL_MAX_RESULTS` | Retrieval API の `maximumNumberOfResults`。デフォルト 10 |
| `TEAMS_AGENT_MODEL` | 返信生成に使う LLM モデル名 |

実装は [src/lib/teams/app.ts](../src/lib/teams/app.ts)。

## 11. Teams app manifest を用意する

`teams/azure/deploy.sh` を使った場合、placeholder 済みの manifest が生成されています。

```text
teams/generated/manifest.json
```

通常はこの生成済み manifest を使ってください。

手動で編集する場合の雛形は次です。

```text
teams/manifest.template.json
```

手動編集時は以下の placeholder を置き換えます。

| placeholder | 内容 |
|---|---|
| `${{TEAMS_APP_ID}}` | Teams app package ID。新しい GUID を入れる |
| `${{MICROSOFT_APP_ID}}` | Entra app の Application client ID |
| `${{BOT_DOMAIN}}` | public domain。`https://` は付けない |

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
      { "name": "ChannelMessage.Read.Group", "type": "Application" }
    ]
  }
}
```

これにより、アプリをインストールした team のチャンネル投稿を mention なしで受け取れます。

## 12. Teams app package を作る

Teams にアップロードする zip を作ります。zip の **直下に** 次の 3 ファイルが必要です（フォルダごと zip しない）。

```text
manifest.json
color.png
outline.png
```

`teams/azure/deploy.sh` は `teams/icons/color.png` と `teams/icons/outline.png` が存在する場合、`teams/generated/teams-app.zip` を自動作成します。

## 13. Teams Developer Portal に app を登録する

Teams クライアントで作業します。

1. Teams を開く
2. 左メニューの `Apps` を開く
3. `Developer Portal` を検索して開く
4. `Apps` を開く
5. `Import app` をクリックする
6. 12 で作った zip を選択する

エラーが出た場合は manifest の placeholder、domain、icon を修正してください。

Developer Portal で手動入力する場合は、次を設定します。

- App ID: `TEAMS_APP_ID`
- Bot ID: `MicrosoftAppId`
- Bot scopes: `Team`, `Personal`
- Valid domains: public domain
- RSC permission: `ChannelMessage.Read.Group`

## 14. Teams に app をインストールする

Developer Portal または Teams の `Apps` 画面で作業します。

1. 登録した app を開く
2. `Preview in Teams` または `Add` をクリックする
3. `Add to a team` を選ぶ
4. 対象の team を選ぶ
5. 対象 channel を選ぶ
6. RSC permission の承認画面が出たら承認する

インストール後、対象 team / channel の通常メッセージが `/api/teams` に届くようになります。

## 15. ユーザーが personal chat でサインインする

Retrieval API は発話ユーザーの delegated token で呼びます。チャンネルで質問するユーザーは一度サインインする必要があります。

1. Teams でこの app を personal app として開く
2. Bot に任意のメッセージを送る
3. サインインカードが表示されたら `Sign in` をクリックする
4. Microsoft 365 アカウントでサインインする
5. 権限同意画面が出たら同意する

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

```text
@chatapp-gateway-teams このプロジェクトの最新資料を踏まえて要点をまとめて
```

期待される動作:

- 投稿が `teams_messages` に保存される
- 保存済みの Teams スレッド/チャンネル文脈を読む
- 発話ユーザーの delegated token で Retrieval API を呼ぶ
- Microsoft 365 の検索結果を踏まえて返信する
- Bot の返信も `teams_messages` に保存される

## 17. チャンネルごとの挙動を設定する

設定ファイル: [src/config/teamsChannels.ts](../src/config/teamsChannels.ts)

```ts
export const teamsChannelConfigs = {
  "19:example@thread.tacv2": {
    triggerOn: "mention",
    retrievalDataSources: ["sharePoint", "oneDriveBusiness"],
  },
};
```

| フィールド | 説明 |
|---|---|
| `triggerOn` | `mention`（mention 時だけ返信）/ `all`（すべての投稿に返信）。通常 `mention` |
| `retrievalDataSources` | `sharePoint` / `oneDriveBusiness` / `externalItem` の組み合わせ |
| `retrievalFilterExpression` | Retrieval API の filter（任意） |

`externalItem` を使う場合は、Entra app に `ExternalItem.Read.All` を追加してください。

## トラブルシュート

### `Teams integration not configured` が返る

次の env が設定されていません。

```text
MicrosoftAppId
MicrosoftAppPassword
MicrosoftAppTenantId
```

ローカルの場合は `local.settings.json` の `Values` に入っているか確認し、サーバーを再起動します。

### `401 authorization header not found` が返る

Teams / Azure Bot から Bot Framework Activity として呼ばれていない可能性があります。

1. Azure Portal → Azure Bot リソース → `Configuration`
2. `Messaging endpoint` が `https://<public-domain>/api/teams` になっているか確認
3. `Channels` で Microsoft Teams が有効になっているか確認

### app を team に追加してもメッセージが保存されない

1. Teams Developer Portal → 対象 app → `Manifest` または `Permissions`
2. RSC permission に次が入っているか確認

```text
ChannelMessage.Read.Group (Application)
```

3. team へのインストール時に RSC permission を承認したか確認

### Bot が返信しない

通常設定では mention されたときだけ返信します。

- Bot を `@<ボット名>` のように mention しているか
- `src/config/teamsChannels.ts` で対象 channel が `triggerOn: "mention"` 以外になっていないか
- gateway のログに Retrieval API エラーが出ていないか

### サインインカードが何度も表示される

1. Azure Portal → Azure Bot リソース → `Configuration` → `OAuth Connection Settings`
2. connection name が `TEAMS_OAUTH_CONNECTION_NAME` と一致しているか
3. client ID が Entra app の Application client ID と一致しているか
4. client secret が `Secret ID` ではなく `Value` になっているか
5. scopes に `Files.Read.All` と `Sites.Read.All` が入っているか

### Retrieval API が 403 を返す

1. Azure Portal → Microsoft Entra ID → App registrations → 対象 app → `API permissions`
2. `Files.Read.All` / `Sites.Read.All` が delegated permission として入っているか
3. 必要に応じて admin consent 済みか
4. 発話ユーザーが対象 SharePoint / OneDrive ファイルにアクセスできるか
5. Retrieval API を利用できる Microsoft 365 Copilot ライセンスを満たしているか

### manifest upload で validDomains エラーが出る

`validDomains` には `https://` を含めません。

```json
"validDomains": ["example.ngrok-free.app"]   // 正
"validDomains": ["https://example.ngrok-free.app"]  // 誤
```

`webApplicationInfo.resource` では `api://` を使います。

```json
"resource": "api://example.ngrok-free.app/<MicrosoftAppId>"
```
