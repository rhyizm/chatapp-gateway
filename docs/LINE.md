# LINE 接続手順

LINE Messaging API の Webhook を `POST /api/line` で受け、AI エージェント（または Codex）に処理を委譲します。

## 0. 用意するもの

- LINE Business ID（個人アカウントでも作成可）
- [LINE Developers Console](https://developers.line.biz/console/) にログインできるアカウント
- この gateway を外部から呼べる public HTTPS URL（ローカル開発時は ngrok / Cloudflare Tunnel など）

公開 URL を以降の例では次のように表します。

```text
https://example.ngrok-free.app
```

LINE の Webhook URL は次になります。

```text
https://example.ngrok-free.app/api/line
```

## 1. Provider と Channel を作成する

LINE Developers Console で作業します。

1. [LINE Developers Console](https://developers.line.biz/console/) を開く
2. 既存の Provider が無ければ `Create a new provider` をクリックして作成する
3. Provider を開き、`Create a Messaging API channel` をクリックする
4. 必要事項を入力する

```text
Channel name: 任意（例: chatapp-gateway-line）
Channel description: 任意
Category / Subcategory: 業種に合わせて選択
```

5. 規約に同意して `Create` をクリックする

## 2. Channel Secret / Access Token を取得する

作成した channel を開きます。

1. `Basic settings` タブを開く
2. `Channel secret` を控える → env `LINE_CHANNEL_SECRET`
3. `Channel ID` を控える → env `LINE_CHANNEL_ID`
4. `Messaging API` タブを開く
5. `Channel access token (long-lived)` セクションで `Issue` をクリックする
6. 表示された token を控える → env `LINE_CHANNEL_ACCESS_TOKEN`

`Channel access token` は再発行すると古い token は無効になります。再発行時は env も更新してください。

## 3. Webhook URL を設定する

同じ channel の `Messaging API` タブで作業します。

1. `Webhook settings` セクションを開く
2. `Webhook URL` に次を入力する

```text
https://example.ngrok-free.app/api/line
```

3. `Update` をクリックする
4. `Use webhook` を **ON** にする
5. （任意）`Verify` をクリックして 200 が返ることを確認する

サーバーが起動していない状態で `Verify` を押すと失敗します。先に `npm run dev:7071` で起動してください。

## 4. 自動応答を無効化する

LINE 公式アカウントには「あいさつメッセージ」「応答メッセージ」というデフォルト機能があり、これが有効だとボットの返信と二重応答になります。

同じ `Messaging API` タブの `LINE Official Account features` 内のリンクから [LINE Official Account Manager](https://manager.line.biz/) を開きます。

1. 対象アカウントを開く
2. `設定` → `応答設定` を開く
3. 次のように設定する

```text
チャットの利用状況: チャット
あいさつメッセージ: オフ
応答メッセージ: オフ
Webhook: オン
```

これで LINE 側は Webhook 経由の応答だけを行うようになります。

## 5. 環境変数を設定する

`local.settings.json` の `Values` に次を追加します。

```json
{
  "Values": {
    "LINE_CHANNEL_ID": "<Channel ID>",
    "LINE_CHANNEL_SECRET": "<Channel secret>",
    "LINE_CHANNEL_ACCESS_TOKEN": "<long-lived access token>",
    "LINE_ADMIN_IDS": "<管理者の LINE userId をカンマ区切り>"
  }
}
```

| 変数 | 用途 |
|---|---|
| `LINE_CHANNEL_ID` | LINE Channel の数値 ID。ログ表示用 |
| `LINE_CHANNEL_SECRET` | Webhook 署名 (`x-line-signature`) の検証 |
| `LINE_CHANNEL_ACCESS_TOKEN` | LINE Messaging API の Bearer token。reply / push に使う |
| `LINE_ADMIN_IDS` | モード切替などの admin コマンドを許可する LINE userId のリスト。カンマ区切りで複数指定可 |
| `DAILY_CHAT_LIMIT` / `MONTHLY_CHAT_LIMIT` | （任意）ユーザーごとのチャット回数上限。0 または未設定で無制限 |

実装は [src/routes/line.ts](../src/routes/line.ts) と [src/lib/utils/lineWebhook.ts](../src/lib/utils/lineWebhook.ts)。

### 管理者 userId の調べ方

管理者本人の LINE アカウントでボットを友だち追加し、何かメッセージを送ると、サーバーログに `userId` が出ます（`U` から始まる 33 文字）。それを `LINE_ADMIN_IDS` に入れます。

## 6. ローカルで起動する

```bash
npm run dev:7071
```

ローカル endpoint:

```text
http://localhost:7071/api/line
```

LINE からは public HTTPS URL が必要なので、トンネル側 URL を `Webhook URL` に設定してください。

## 7. 動作確認する

1. 友だち追加 URL（`Messaging API` タブの QR コードまたは `Add friend` URL）からボットを友だち追加する
2. ボットに任意のテキストメッセージを送る
3. サーバーログに次のような行が出ることを確認する

```text
[LINE] event received: ...
```

4. ボットが応答メッセージを返すことを確認する

メッセージを送ったのに応答が無い場合は次を確認します。

- LINE Webhook URL が `/api/line` で終わっているか
- `Use webhook` が ON か
- `LINE Official Account Manager` 側で `応答メッセージ` が **オフ** になっているか
- サーバーログに `Invalid LINE signature` が出ていないか（出ている場合は `LINE_CHANNEL_SECRET` のミスマッチ）
- `LINE_CHANNEL_ACCESS_TOKEN` の発行が完了しているか

## よくある詰まりどころ

- `Verify` が失敗する → サーバーが起動していない、または public URL が間違っている
- `Invalid signature` がログに出る → `LINE_CHANNEL_SECRET` を控え間違えた、または env を更新後にサーバーを再起動していない
- ボットが何も返さない → `応答メッセージ` がオフになっていない（LINE 側で先に応答してしまう）
- 友だち追加直後に何か返したい → `follow` イベントを `src/routes/line.ts` で実装済み。動作しなければ Webhook URL とサインインを再確認
- `push` がエラーになる → `LINE_CHANNEL_ACCESS_TOKEN` が失効している（再発行で旧 token は即時失効）
