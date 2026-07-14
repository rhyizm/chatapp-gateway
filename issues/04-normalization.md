# 04. 正規化仕様書

## 1. 目的

Outlook / Teams / Slack / LINE の raw データを、共通の `UnifiedConversation` / `UnifiedMessage` / `UnifiedAttachment` に変換するルールを定義する。

## 2. 基本方針

- Webhook ハンドラは raw 保存までを主責務とする。
- 正規化は `normalize_message` job で行う。
- 正規化処理は冪等であること。
- チャネル固有情報は失わず、raw layer に戻れるようにする。
- AI が読む本文は `unified_messages.text` に保存する。
- HTML、引用、添付、OCR の扱いは enrichment として段階的に改善可能にする。

## 3. 正規化処理の入力と出力

### 入力

```ts
type NormalizeMessageInput = {
  channelType: "outlook" | "teams" | "slack" | "line";
  rawSourceTable: string;
  rawSourceId: string;
};
```

### 出力

```ts
type NormalizeMessageOutput = {
  conversationId: string;
  messageId: string;
  attachmentIds: string[];
  status: "normalized" | "failed";
  error?: string;
};
```

## 4. 共通マッピング

| Unified 項目 | 説明 |
|---|---|
| `channelType` | 外部サービス種別 |
| `conversation.externalId` | 会話単位を識別する外部 ID または合成 ID |
| `conversation.type` | `outlook_thread` など |
| `conversation.level` | `space` または `thread` |
| `message.externalMessageId` | 外部サービスのメッセージ ID |
| `message.parentMessageId` | 返信元が明確な場合に保存 |
| `message.subject` | Outlook 件名など |
| `message.text` | AI が読む本文 |
| `message.html` | HTML 本文がある場合 |
| `message.sentAt` | 外部サービス上の送信日時 |
| `message.receivedAt` | gateway が受信した日時 |
| `message.permalink` | 外部サービスの表示 URL |
| `message.rawSourceTable` | raw table 名 |
| `message.rawSourceId` | raw table の ID |

## 5. チャネル別マッピング表

| Unified 項目 | Outlook | Teams | Slack | LINE |
|---|---|---|---|---|
| `channelType` | `outlook` | `teams` | `slack` | `line` |
| `conversation.type` | `outlook_thread` | `teams_channel` / `teams_post_thread` | `slack_channel` / `slack_thread` | `line_room` / `line_group` / `line_user_chat` |
| `conversation.externalId` | Graph conversationId | channelId or channelId:replyToId | channelId or channelId:threadTs | roomId / groupId / userId |
| `message.externalMessageId` | Graph message id | Activity id | ts | message id |
| `message.parentMessageId` | inReplyTo が取れる場合 | replyToId が取れる場合 | thread_ts が ts と異なる場合 | replyToken 等で取れる場合のみ |
| `message.subject` | subject | null | null | null |
| `message.text` | bodyPreview / body text | activity text | event text | message text |
| `message.html` | body html | activity html があれば | null | null |
| `author.email` | from.emailAddress.address | userPrincipalName が取れる場合 | profile.email が取れる場合 | 原則 null |
| `author.externalUserId` | from id または email | AAD user id | Slack user id | LINE user id |

## 6. Conversation 生成ルール

### 6.1 Outlook

- `conversation.type = outlook_thread`
- `conversation.level = thread`
- `conversation.externalId = Graph message conversationId`
- `conversation.title = subject` の正規化後文字列
- `parentConversationId = null`

件名の `Re:` / `Fwd:` は title 正規化時に除去してよい。ただし raw subject は `message.subject` に保持する。

### 6.2 Teams

Teams は原則として 2 階層で扱う。

```text
Teams Channel Conversation(level=space)
  └─ Teams Post Thread Conversation(level=thread)
```

- チャネル単位:
  - `conversation.type = teams_channel`
  - `level = space`
  - `externalId = teamId:channelId`
- 投稿スレッド単位:
  - `conversation.type = teams_post_thread`
  - `level = thread`
  - `externalId = teamId:channelId:rootActivityId`
  - `parentConversationId = teams_channel conversation id`

rootActivityId が取れない通常投稿の場合、Activity id を root とする。

### 6.3 Slack

Slack も原則として 2 階層で扱う。

```text
Slack Channel Conversation(level=space)
  └─ Slack Thread Conversation(level=thread)
```

- チャンネル単位:
  - `conversation.type = slack_channel`
  - `level = space`
  - `externalId = teamId:channelId`
- スレッド単位:
  - `conversation.type = slack_thread`
  - `level = thread`
  - `externalId = teamId:channelId:thread_ts`
  - `parentConversationId = slack_channel conversation id`

`thread_ts` がない投稿は、`thread_ts = ts` として thread conversation を作る。

### 6.4 LINE

LINE は MVP では 1 階層で扱う。

- `conversation.level = space`
- `conversation.type` は source type に応じて以下:
  - user: `line_user_chat`
  - group: `line_group`
  - room: `line_room`
- `conversation.externalId = source.userId | groupId | roomId`

将来的に reply thread を取れる場合は `level = thread` を追加する。

## 7. Message 生成ルール

### 7.1 本文抽出

`message.text` は AI が読む本文である。

優先順位:

1. プレーンテキスト本文
2. HTML からタグ除去した本文
3. bodyPreview
4. 添付/OCR の summary
5. 空文字

空文字の場合でも、添付のみメッセージとして保存する。

### 7.2 Outlook 本文クリーニング

Outlook は引用返信が多いため、MVP では以下を行う。

- HTML のタグ除去
- 署名除去は best effort
- `From:` / `Sent:` / `To:` / `Subject:` 以降の引用除去は best effort
- クリーニング前本文は raw layer に保持

### 7.3 Slack / Teams のメンション

MVP では、本文中の `<@U123>` や Teams mention tag は表示名解決できる場合のみ置換する。

置換できない場合は raw mention text を残す。

将来的に `message_mentions` テーブルを追加する。

## 8. Author / Identity 抽出ルール

正規化時点では `Identity` を作成または取得するための `ActorCandidate` を生成する。

```ts
type ActorCandidate = {
  channelType: ChannelType;
  externalUserId?: string | null;
  externalWorkspaceId?: string | null;
  externalTenantId?: string | null;
  email?: string | null;
  displayName?: string | null;
  username?: string | null;
};
```

`resolve_identity` job がこれを元に `identities` を upsert する。

## 9. Attachment 正規化

### 9.1 共通ルール

- raw attachment table がある場合は `unified_attachments.rawSourceTable` / `rawSourceId` を保存する。
- ファイル保存済みの場合は `storagePath` を保存する。
- OCR 結果がある場合は `ocrResultId` または `extractedText` を保存する。
- OCR が未完了でも attachment record は作る。

### 9.2 OCR 連携

既存 README では、Outlook / Slack / Teams 経由で受信した添付ファイルを minOCR に投げ、`ocr_results` に保存する構成がある。正規化レイヤーは `ocr_results` の結果を参照し、必要に応じて `unified_attachments.extractedText` に反映する。

## 10. 重複排除・冪等性

### 10.1 Conversation

以下の stable key で upsert する。

```text
channelType + externalWorkspaceId + externalTenantId + externalId
```

### 10.2 Message

以下の stable key で upsert する。

```text
channelType + externalWorkspaceId + externalTenantId + externalMessageId
```

外部 ID がグローバルに一意でないサービスでは workspace / tenant を必ず含める。

### 10.3 Attachment

可能なら以下で upsert する。

```text
messageId + externalAttachmentId
```

externalAttachmentId がない場合は以下を使う。

```text
messageId + filename + sizeBytes
```

ただしこの場合は完全な一意性を保証できない。

## 11. 正規化失敗時

正規化に失敗した場合は以下を行う。

- raw データは削除しない
- `normalization_status = failed`
- `normalization_error` に短いエラー理由を保存
- job retry 対象にする
- 本文や個人情報をエラーログに出しすぎない

## 12. Backfill

既存 raw table から過去データを正規化する場合は、以下の順で行う。

1. channel ごとに raw message ids を列挙
2. `normalize_message` job を enqueue
3. upsert により重複を避ける
4. 正規化失敗分だけ再実行できるようにする

## 13. 実装インターフェース

```ts
interface ChannelNormalizer {
  channelType: ChannelType;
  normalize(input: NormalizeMessageInput): Promise<NormalizeMessageOutput>;
}

class OutlookNormalizer implements ChannelNormalizer {}
class TeamsNormalizer implements ChannelNormalizer {}
class SlackNormalizer implements ChannelNormalizer {}
class LineNormalizer implements ChannelNormalizer {}
```

## 14. テスト観点

- 同じ raw message を 2 回 normalize しても message が重複しない
- Slack thread と channel が親子関係になる
- Teams channel と post thread が親子関係になる
- Outlook の同じ conversationId が同じ conversation に入る
- LINE room の message が同じ conversation に入る
- attachment のない message が保存できる
- text が空でも attachment message として保存できる
- author が不明でも message が保存できる
