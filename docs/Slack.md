# Slack 接続手順

Slack Events API の Webhook を `POST /api/slack` で受け、AI エージェントに処理を委譲します。チャンネル単位で挙動を切り替え（`mention` 応答 / 全メッセージ応答、`codex` 連携）できます。

## 0. 用意するもの

- 対象 Slack ワークスペースで App をインストールできる権限（Workspace owner / admin）
- この gateway を外部から呼べる public HTTPS URL（ローカル開発時は ngrok / Cloudflare Tunnel など）

公開 URL を以降の例では次のように表します。

```text
https://example.ngrok-free.app
```

Slack の Event 受信 URL は次になります。

```text
https://example.ngrok-free.app/api/slack
```

## 1. Slack App を作成する

App は **manifest.json から作る方法（推奨）** と **UI で 1 つずつ設定する方法** の 2 通りがあります。このリポジトリには [slack/manifest.json](../slack/manifest.json) を同梱しているので、通常は manifest 方式が早いです。

### 方式 A: manifest.json から作成する（推奨）

[Slack API: Your Apps](https://api.slack.com/apps) で作業します。

1. `Create New App` をクリックする
2. `From a manifest` を選ぶ
3. 対象ワークスペースを選んで `Next`
4. `JSON` タブを開く
5. [slack/manifest.json](../slack/manifest.json) の中身を貼り付ける
6. `request_url` の `https://chatapp-gateway.misclib.com/api/slack` を、自分の公開 URL（例: `https://example.ngrok-free.app/api/slack`）に書き換える
7. `Next` → `Create` をクリックする

これだけで scope と event subscriptions が一括で設定されます。あとは「2. App をワークスペースにインストールする」に進んでください。

> manifest を後から書き換えたい場合は、App 設定画面の左メニュー `App Manifest` から JSON を直接編集できます。`request_url` を変えたら **Verification が再実行**されるので、サーバーを起動した状態で保存してください。

#### 同梱 manifest が宣言している内容

scope (Bot):

```text
channels:history    パブリックチャンネル履歴
groups:history      プライベートチャンネル履歴
im:history          DM 履歴
mpim:history        グループ DM 履歴
channels:read       パブリックチャンネル一覧
groups:read         プライベートチャンネル一覧
im:read             DM 一覧
mpim:read           グループ DM 一覧
chat:write          ボットからの投稿
```

bot events:

```text
message.channels    パブリックチャンネル投稿
message.groups      プライベートチャンネル投稿
message.im          DM
message.mpim        グループ DM
```

mention は `message.*` イベントの中で本文から検出する設計なので、`app_mentions:read` / `app_mention` は不要です。`socket_mode` は無効（HTTP モードで受ける）。

機能拡張で必要になりがちな scope 例: `files:read`（添付ダウンロード）、`users:read`（プロフィール解決）。必要になったら manifest に追記して保存し、`Reinstall to Workspace` を実行します。

### 方式 B: UI で個別に設定する

manifest を使わない場合は次の手順で同じ状態に持っていきます。

1. `Create New App` → `From scratch`
2. 名前と対象ワークスペースを入力して `Create App`
3. 左メニュー `OAuth & Permissions` → `Bot Token Scopes` に上の 9 個の scope を追加
4. 左メニュー `Event Subscriptions` → `Enable Events` を **ON**
5. `Request URL` に `https://example.ngrok-free.app/api/slack` を入力（`SLACK_SIGNING_SECRET` 設定済み + サーバー起動済みであること）
6. `Verified` の緑バッジが出たら `Subscribe to bot events` に上の 4 個の event を追加
7. `Save Changes` をクリック

URL Verification で失敗する場合:
- サーバーが起動していない
- Public URL が間違っている
- `SLACK_SIGNING_SECRET` が未設定（先に env を設定してから Verify すること）

## 2. App をワークスペースにインストールする

左メニューで `Install App` を開きます。

1. `Install to Workspace` をクリックする
2. 権限同意画面で `Allow` をクリックする
3. 表示された `Bot User OAuth Token`（`xoxb-...` で始まる）を控える → env `SLACK_BOT_TOKEN`

`Basic Information` を開き、`App Credentials` の `Signing Secret` を控える → env `SLACK_SIGNING_SECRET`

scope を後から追加した場合は、再度 `Install App` 画面で `Reinstall to Workspace` を実行する必要があります。

## 3. 環境変数を設定する

`local.settings.json` の `Values` に次を追加します。

```json
{
  "Values": {
    "SLACK_BOT_TOKEN": "xoxb-...",
    "SLACK_SIGNING_SECRET": "<signing secret>"
  }
}
```

| 変数 | 用途 |
|---|---|
| `SLACK_BOT_TOKEN` | Bolt SDK から Slack API を呼ぶ Bearer token |
| `SLACK_SIGNING_SECRET` | Slack からの request 署名検証 |

未設定だと起動時に次のログが出て、Slack 機能だけが無効になります（他の連携は動きます）。

```text
[Slack] SLACK_BOT_TOKEN または SLACK_SIGNING_SECRET が未設定のため Slack 連携を無効化します。
```

実装は [src/lib/slack/app.ts](../src/lib/slack/app.ts) と [src/routes/slack.ts](../src/routes/slack.ts)。

## 4. ボットをチャンネルに招待する

Slack クライアントで作業します。

1. ボットに反応させたいチャンネルを開く
2. メッセージ欄に `/invite @<ボット名>` を入力して送信する
3. もしくは チャンネル名 → `Integrations` タブ → `Add an App` から追加する

DM の場合は、Slack 検索欄からボット名を検索してダイレクトメッセージを開くだけで OK です。

## 5. チャンネルごとの挙動を設定する

`src/config/slackChannels.ts` でチャンネル単位の挙動を切り替えます。

### チャンネル ID を取得する

Slack でチャンネルを右クリック → `チャンネル詳細を表示` → 最下部に `C` から始まるチャンネル ID が表示されます。これをコピーします。

### 設定エントリを追加する

[src/config/slackChannels.ts](../src/config/slackChannels.ts) を編集します。

```ts
export const slackChannelConfigs: Record<string, SlackChannelConfig> = {
  C0AMTMFKPPD: {
    type: "codex",
    projectRoot: "/Users/rhyizm/Repos/kicho-ai",
  },
  // 追加例
  C1XXXXXXXXX: {
    type: "codex",
    projectRoot: "/path/to/your/project",
    triggerOn: "mention",
  },
};
```

| フィールド | 説明 |
|---|---|
| `type` | 現在は `codex` のみ。指定した `projectRoot` で Codex を呼び出して返信する |
| `projectRoot` | Codex を実行するプロジェクトのルートパス |
| `triggerOn` | `all`（全メッセージに反応）/ `mention`（@メンション時のみ）。デフォルト `all` |

設定ファイルはサーバー起動時に読まれるので、変更後は再起動してください。

```bash
npm run dev:7071
```

### デフォルトチャンネルの挙動

`slackChannelConfigs` に登録されていないチャンネルでは、ボットへの `@メンション` のみ AI が返信します（Codex は使用しません）。

## 6. 動作確認する

1. ボットを招待したチャンネルで `@<ボット名> こんにちは` と投稿する
2. サーバーログに次が出ることを確認する

```text
[Slack] 受信 body: {...}
```

3. ボットが返信することを確認する

`codex` 設定済みのチャンネルなら、`projectRoot` 配下で Codex が実行されて結果が返ります。Slack スレッドと Codex セッションは自動で対応付けられるので、同じスレッド内でやり取りすると会話が継続します。

## よくある詰まりどころ

- URL Verification が失敗する → サーバー未起動、または `SLACK_SIGNING_SECRET` が空 / 違う値
- `not_in_channel` エラーが API 応答に出る → ボットを `/invite @<ボット名>` でチャンネルに招待していない
- DM に反応しない → `im:history` `im:read` が scope に入っていない、または `message.im` event が購読されていない（同梱 manifest なら設定済み）
- グループ DM に反応しない → `mpim:history` `mpim:read` が scope に入っていない、または `message.mpim` event が購読されていない
- `missing_scope` エラー → scope を追加した後 `Reinstall to Workspace` を忘れている
- ファイル添付が読めない → `files:read` scope を manifest に追加 → `Reinstall to Workspace`
- 大量にメッセージが流れて反応がうるさい → `triggerOn: "mention"` に変更する
- 既存トークンが急に動かなくなった → ワークスペース管理者が App をアンインストール / 再インストールした可能性。`Bot User OAuth Token` を取り直して env を更新
