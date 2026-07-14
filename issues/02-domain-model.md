# 02. ドメインモデル仕様書

## 1. 目的

この文書は、chatapp-gateway の Cross-Channel Context Layer で使用するドメイン用語とエンティティ関係を定義する。開発者間で「チャネル」「スレッド」「人物」「トピック」などの意味がずれないことを目的とする。

## 2. 用語定義

| 用語 | 定義 |
|---|---|
| Channel | Outlook / Teams / Slack / LINE など、外部サービスの種類 |
| Conversation | チャネル内で会話が継続する単位。メールスレッド、Slack チャンネル、Slack スレッド、Teams チャネル、Teams 投稿スレッド、LINE ルームなど |
| Message | 外部サービスから受信した発話・投稿・メール・通知 |
| Attachment | Message に添付されたファイル |
| Actor | メッセージの送信者・受信者・メンション対象として出現する外部サービス上の主体 |
| Identity | チャネル上の外部アカウント。例: Slack user id、Outlook email、Teams AAD user id、LINE user id |
| Person | アプリ内で統合された同一人物 |
| Project | 業務上のプロジェクト単位 |
| Topic | Project 内の論点・作業・議論単位 |
| Classification | Message を Project / Topic に紐づけた推定結果 |
| TopicSummary | Topic の現在状態を表す累積要約 |
| Decision | 議論から抽出された決定事項 |
| ActionItem | 議論から抽出された TODO / タスク |

## 3. チャネル層とスレッド層

ユーザー定義として、以下を採用する。

| チャネル層 | スレッド層の代表例 |
|---|---|
| Outlook | Outlook のメールスレッド |
| Teams | Teams のチャネル、投稿スレッド |
| Slack | Slack のチャンネル、Slack スレッド |
| LINE | LINE のチャットルーム、グループ、ユーザーチャット |

ただし、実装上は Slack チャンネルや Teams チャネルのような「場」と、Slack thread / Teams post thread のような「具体的議論」を区別できるようにする。

```text
Conversation(level = "space")
  └─ Conversation(level = "thread")
       └─ Message
```

例:

| サービス | space | thread |
|---|---|---|
| Outlook | mailbox / folder | email conversation thread |
| Teams | team channel | post thread |
| Slack | channel | message thread |
| LINE | room / group / user chat | 原則同じ。将来 reply thread を追加可能 |

## 4. エンティティ関係

```text
Channel
  └─ Conversation
       └─ Message
            ├─ Attachment
            └─ Identity
                 └─ Person

Project
  └─ Topic
       ├─ MessageClassification
       │    └─ Message
       ├─ TopicSummary
       ├─ Decision
       └─ ActionItem

Person
  └─ ProjectMember
       └─ Project
```

## 5. Channel

外部サービス種別を表す。

```ts
type ChannelType = "outlook" | "teams" | "slack" | "line";
```

### 注意

- Channel はサービス種別であり、Slack workspace や Teams tenant ではない。
- workspace / tenant / account は `Conversation` または `Identity` の外部情報として保持する。

## 6. Conversation

会話が継続する単位を表す。

```ts
type ConversationLevel = "space" | "thread";

type ConversationType =
  | "outlook_thread"
  | "teams_channel"
  | "teams_post_thread"
  | "slack_channel"
  | "slack_thread"
  | "line_room"
  | "line_group"
  | "line_user_chat";
```

### ルール

- `Conversation.id` は内部 UUID。
- `Conversation.externalId` はチャネル側の ID から生成する。
- `parentConversationId` により space と thread の親子関係を表現する。
- MVP では parent が取れない場合は null でよい。

## 7. Message

外部サービスから受信した発話・投稿・メールを表す。

### ルール

- Message は必ず 1 つの Conversation に属する。
- Message は 0 個以上の Attachment を持つ。
- Message は author Identity を持つ。ただし解決不能な場合は null を許容する。
- Person 解決前でも Message は保存する。
- Message の原本は raw layer にある。UnifiedMessage は正規化ビューである。

## 8. Identity と Person

### Identity

外部サービス上のアカウントを表す。

例:

- Outlook の `tanaka@example.com`
- Teams の AAD user id
- Slack の `U123456`
- LINE の user id

### Person

アプリ内で統合された同一人物を表す。

```text
Person: 田中 太郎
  ├─ Outlook Identity: tanaka@example.com
  ├─ Teams Identity: aad-user-id-xxx
  ├─ Slack Identity: U123456
  └─ LINE Identity: Uxxxxxxxx
```

### ルール

- `Identity` は必ずしも `Person` に紐づいていなくてよい。
- `Person` は複数の `Identity` を持てる。
- 1 つの `Identity` は同時に複数の `Person` へ紐づけてはならない。
- LLM 判断のみで `Identity` を `Person` へ自動統合してはならない。

## 9. Project と Topic

### Project

業務上のプロジェクトを表す。

例:

- `chatapp-gateway`
- `kicho-ai`
- `顧客A 請求書OCR案件`

### Topic

Project 内の論点・作業・議論単位を表す。

例:

- `Teams連携`
- `Outlook subscription renewal`
- `Slack Codex channel routing`
- `Identity resolution`

### ルール

- Topic は必ず Project に属する。
- Message は直接 Project / Topic を持つのではなく、`MessageClassification` を通じて紐づく。
- Topic は AI により提案される場合があるが、confidence が低い場合は作成せず `unknown` 扱いにする。

## 10. Classification

Message を Project / Topic に分類した結果を表す。

### ルール

- Classification は履歴として保存する。
- 最新の Classification が常に正しいとは限らない。
- `classifierVersion` を持たせ、再分類可能にする。
- ルール分類、LLM 分類、人間修正を source で区別する。

## 11. TopicSummary

Topic の現在状態を表す累積要約である。

含める情報:

- 現在の要約
- 最新進捗
- 未解決論点
- 決定事項
- TODO
- リスク
- 参照元 message ids

### ルール

- すべての過去メッセージを毎回 AI に渡さない。
- TopicSummary は差分更新する。
- 必要に応じて full rebuild できるように sourceMessageIds を保持する。

## 12. ProjectMember

Person が Project においてどの役割を持つかを表す。

例:

- owner
- developer
- reviewer
- client
- stakeholder
- unknown

ProjectMember は分類や TODO 抽出の補助情報として利用する。

## 13. Source of Truth

| 情報 | Source of Truth |
|---|---|
| メッセージ原文 | raw layer |
| 正規化メッセージ | unified_messages |
| 人物統合 | persons / identities |
| 分類結果 | message_classifications |
| 現在のトピック状態 | topic_summaries の最新有効版 |
| 決定事項 | decisions |
| TODO | action_items |

## 14. ID 戦略

| ID | 方針 |
|---|---|
| 内部 ID | UUID または cuid。DB 内の主キー |
| external ID | 外部サービスが返す ID。重複排除に使う |
| stable key | `channelType + externalWorkspaceId + externalId` などから構成 |

外部 ID を内部 ID として使わない。外部仕様変更や channel 間衝突を避けるためである。
