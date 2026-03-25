# chatapp-gateway

LINE / Slack / Mail の Webhook を受け取り、AI エージェントに処理を委譲するゲートウェイサーバー。

## エンドポイント

| パス | 説明 |
|---|---|
| `POST /api/line` | LINE Webhook |
| `POST /api/mail` | Microsoft Graph メール通知 |
| `POST /api/slack` | Slack Events API |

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
