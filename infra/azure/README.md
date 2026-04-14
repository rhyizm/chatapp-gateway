# Azure 一括セットアップ

このフォルダは Teams Agent 用の Azure / Entra / Azure Bot 設定を作るためのものです。

通常は Bicep を直接実行せず、`deploy.sh` を使います。`deploy.sh` が Bicep と Azure CLI を正しい順番で実行します。

## 作成されるもの

`deploy.sh` が作成/更新するもの:

1. Microsoft Entra app registration
2. Microsoft Entra service principal
3. Retrieval API 用 Graph delegated permission の宣言
4. Entra app の client secret
5. Azure Bot resource
6. Azure Bot の messaging endpoint
7. Microsoft Teams channel
8. Azure Bot OAuth connection
9. `teams/generated/manifest.json`

Bicep/Script だけでは完結しないもの:

- Graph delegated permission の admin consent
- Teams app package の zip 作成
- Teams app の tenant へのアップロード
- 対象 team への app install
- RSC permission の同意

Teams app install と RSC 同意は `teams/README.md` を参照してください。

## ファイル構成

```text
infra/azure/
  .env.example
  deploy.sh
  01-app-registration.bicep
  02-bot.bicep
  bicepconfig.json
  README.md
```

`01-app-registration.parameters.example.json` と `02-bot.parameters.example.json` は、Bicep を個別に実行したい場合の参考用です。通常は編集不要です。

## 1. env file を作る

```sh
cp infra/azure/.env.example infra/azure/.env.local
```

`infra/azure/.env.local` を編集します。

```env
AZURE_SUBSCRIPTION_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_RESOURCE_GROUP=rg-chatapp-gateway-dev
AZURE_LOCATION=japaneast

BOT_DOMAIN=example.ngrok-free.app

APP_DISPLAY_NAME=chatapp-gateway-teams-agent-dev
APP_UNIQUE_NAME=chatapp-gateway-teams-agent-dev
INCLUDE_EXTERNAL_ITEM_READ_ALL=false

BOT_NAME=chatapp-gateway-teams-agent-dev
BOT_DISPLAY_NAME=Chat App Gateway
BOT_SKU=F0

OAUTH_CONNECTION_NAME=Microsoft365
OAUTH_SCOPES=openid profile offline_access Files.Read.All Sites.Read.All

TEAMS_APP_ID=
```

### 値の意味

| env | 説明 |
|---|---|
| `AZURE_SUBSCRIPTION_ID` | デプロイ先 subscription ID |
| `AZURE_RESOURCE_GROUP` | Azure Bot を作る resource group |
| `AZURE_LOCATION` | resource group の location |
| `BOT_DOMAIN` | gateway の public domain。`https://` は付けない |
| `APP_DISPLAY_NAME` | Entra app registration の表示名 |
| `APP_UNIQUE_NAME` | Graph Bicep 用の一意な名前。後から変えない |
| `INCLUDE_EXTERNAL_ITEM_READ_ALL` | Copilot connectors を Retrieval 対象にする場合は `true` |
| `BOT_NAME` | Azure Bot resource 名。Azure 内で一意にする |
| `BOT_DISPLAY_NAME` | Azure Bot の表示名 |
| `BOT_SKU` | `F0` または `S1` |
| `OAUTH_CONNECTION_NAME` | Azure Bot OAuth connection 名。アプリ側の `TEAMS_OAUTH_CONNECTION_NAME` と一致させる |
| `OAUTH_SCOPES` | OAuth connection が要求する delegated scopes |
| `TEAMS_APP_ID` | Teams app manifest の ID。空なら `deploy.sh` が GUID を生成 |

## 2. Azure にログインする

```sh
az login
```

subscription の切り替えは `deploy.sh` が `AZURE_SUBSCRIPTION_ID` を使って行います。

## 3. 一括デプロイする

```sh
infra/azure/deploy.sh --env infra/azure/.env.local
```

`--env` を省略した場合は、`infra/azure/.env.local` を読みます。

```sh
infra/azure/deploy.sh
```

`deploy.sh` は次の順番で処理します。

1. `.env.local` を読む
2. resource group を作成または確認する
3. `01-app-registration.bicep` を実行する
4. output から `applicationClientId` と `microsoftAppTenantId` を取得する
5. `az ad app credential reset` で client secret を作成する
6. 一時 parameter file を `/tmp` に作る
7. `02-bot.bicep` を実行する
8. `teams/manifest.template.json` から `teams/generated/manifest.json` を生成する
9. `local.settings.json` / app settings に入れる値を表示する

## 4. 出力された値をアプリ設定に入れる

`deploy.sh` の最後に次のような値が表示されます。

```text
MicrosoftAppId=...
MicrosoftAppPassword=...
MicrosoftAppTenantId=...
TEAMS_OAUTH_CONNECTION_NAME=Microsoft365
TEAMS_GRAPH_OBO_SCOPES=https://graph.microsoft.com/.default
```

ローカル実行で使うファイルは、repo 直下の次のファイルです。

```text
/Users/rhyizm/Repos/chatapp-gateway/local.settings.json
```

このファイルの `Values` オブジェクトに、`deploy.sh` が表示した値を追加または上書きします。

例:

```json
{
  "IsEncrypted": false,
  "Values": {
    "AzureWebJobsStorage": "UseDevelopmentStorage=true",
    "FUNCTIONS_WORKER_RUNTIME": "node",
    "MicrosoftAppId": "<deploy.sh output>",
    "MicrosoftAppPassword": "<deploy.sh output>",
    "MicrosoftAppTenantId": "<deploy.sh output>",
    "TEAMS_OAUTH_CONNECTION_NAME": "Microsoft365",
    "TEAMS_GRAPH_OBO_SCOPES": "https://graph.microsoft.com/.default",
    "TEAMS_RETRIEVAL_MAX_RESULTS": "10",
    "TEAMS_AGENT_MODEL": "gpt-5-mini"
  }
}
```

既存の `local.settings.json` に他の値が入っている場合は消さず、`Values` の中に上の Teams 関連キーだけ追加してください。

この repo では起動時に [src/index.ts](/Users/rhyizm/Repos/chatapp-gateway/src/index.ts) が `local.settings.json` を読み込み、`process.env` に反映します。

Azure App Service / Azure Functions などにデプロイする場合は、`local.settings.json` ではなく、デプロイ先リソースの `Environment variables` / `Application settings` に同じキーを設定します。

`MicrosoftAppPassword` は secret です。安全な場所に保存してください。`deploy.sh` 実行後に Azure CLI から同じ値を再取得することはできません。

## 5. admin consent を付与する

`deploy.sh` は Graph delegated permission を app registration に宣言します。ただし tenant の設定によっては admin consent が別途必要です。

Portal で行う場合:

1. Azure Portal を開く
2. `Microsoft Entra ID` を開く
3. `App registrations` を開く
4. `APP_DISPLAY_NAME` の app を開く
5. `API permissions` を開く
6. `Grant admin consent for <tenant>` をクリックする

## 6. Teams manifest を使う

Teams にアップロードするアプリパッケージは zip ファイルです。zip の直下に次の3ファイルが必要です。

```text
manifest.json
color.png
outline.png
```

それぞれの意味:

| ファイル | 必須 | サイズ | 内容 |
|---|---:|---|---|
| `manifest.json` | 必須 | JSON | Teams app の定義。Bot ID、scope、RSC permission、valid domain などを含む |
| `color.png` | 必須 | 192 x 192 px | Teams のアプリ一覧や詳細で使われるフルカラーアイコン |
| `outline.png` | 必須 | 32 x 32 px | Teams のサイドバー等で使われる透明背景のアウトラインアイコン。線は白が推奨 |

この repo では、元になる manifest template は次です。

```text
teams/manifest.template.json
```

`deploy.sh` はこの template の placeholder を置き換えて、次を生成します。

```text
teams/generated/manifest.json
teams/generated/package/manifest.json
```

すでに古い `deploy.sh` を実行済みで `teams/generated/manifest.json` だけが存在する場合は、修正後の `deploy.sh` を再実行するか、次で package 用 manifest を作れます。

```sh
cp teams/generated/manifest.json teams/generated/package/manifest.json
```

置き換えられる placeholder:

- `${{TEAMS_APP_ID}}`
- `${{MICROSOFT_APP_ID}}`
- `${{BOT_DOMAIN}}`

アイコンは事前に次のパスに置いてください。

```text
teams/icons/color.png
teams/icons/outline.png
```

`deploy.sh` 実行時にこの2ファイルが存在する場合、次の package 用ディレクトリへコピーされます。アイコンが存在しない場合、`manifest.json` だけが作られ、zip は作られません。

```text
teams/generated/package/manifest.json
teams/generated/package/color.png
teams/generated/package/outline.png
```

さらに `zip` コマンドが使える環境では、Teams にアップロードする zip も自動生成されます。

```text
teams/generated/teams-app.zip
```

`teams/generated/teams-app.zip` が生成されていれば、それを Teams Developer Portal にアップロードしてください。

zip が自動生成されなかった場合は、`teams/generated/package/` の中身を zip 化します。重要なのは、zip の直下に `manifest.json`, `color.png`, `outline.png` があることです。`package` フォルダ自体を zip の中に入れないでください。

悪い例:

```text
package/manifest.json
package/color.png
package/outline.png
__MACOSX/...
```

良い例:

```text
manifest.json
color.png
outline.png
```

手動で作る例:

```sh
cd teams/generated/package
zip -r ../teams-app.zip manifest.json color.png outline.png
```

Teams へのアップロード、team への追加、RSC 同意までの手順:

1. Microsoft Teams 管理センター (https://admin.teams.microsoft.com/dashboard) を開く
2. 左メニューの `Teams のアプリ` を開く
3. `アプリの管理` を開く
4. 右上または画面上部の `アクション` をクリックする
5. `新しいアプリをアップロード` を選ぶ
6. `teams/generated/teams-app.zip` を選択する
7. アプリの確認ダイアログが出たら `追加` をクリックする
8. 追加先の選択が出たら、`チーム` を選ぶ
9. 対象の team と channel を選んで追加する
10. チーム所有者に RSC 権限の同意画面が表示されたら承認する

## 既存 App registration を使う場合

既存 App registration を使う場合は、`deploy.sh` ではなく `02-bot.bicep` を直接実行します。

必要なもの:

- Application client ID
- Directory tenant ID
- client secret Value
- Graph delegated permissions
  - `Files.Read.All`
  - `Sites.Read.All`
  - 必要なら `ExternalItem.Read.All`

例:

```sh
az deployment group create \
  --resource-group rg-chatapp-gateway-dev \
  --template-file infra/azure/02-bot.bicep \
  --parameters \
    botName=chatapp-gateway-teams-agent-dev \
    botDisplayName='Chat App Gateway' \
    botDomain=example.ngrok-free.app \
    microsoftAppId=<existing-client-id> \
    microsoftAppTenantId=<tenant-id> \
    microsoftAppPassword=<client-secret-value>
```

## 注意点

### `BOT_DOMAIN`

`BOT_DOMAIN` には `https://` を含めません。

正:

```text
example.ngrok-free.app
```

誤:

```text
https://example.ngrok-free.app
```

### `APP_UNIQUE_NAME`

`APP_UNIQUE_NAME` は Graph Bicep が app registration を一意に識別するための名前です。後から変更しないでください。

### client secret

`deploy.sh` は client secret を自動発行しますが、表示されるのは実行時だけです。必要なら password manager や Key Vault に保存してください。

### serviceProviderId

`02-bot.bicep` の OAuth connection は Azure Active Directory v2 の service provider を指定しています。

```bicep
serviceProviderId: '30dd229c-58e3-4a48-bdfd-91ec48eb906c'
serviceProviderDisplayName: 'Azure Active Directory v2'
```

Azure 側の provider ID が tenant/環境によって異なる場合は、Portal で OAuth connection を一度作成し、ARM export で値を確認してください。
