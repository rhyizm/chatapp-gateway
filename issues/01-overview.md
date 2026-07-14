# 01. 全体設計書: Cross-Channel Context Layer

## 1. 目的

chatapp-gateway に、Outlook / Teams / Slack / LINE を横断してメッセージを正規化し、AI がプロジェクト別・トピック別の進捗や議論を文脈として利用できるレイヤーを追加する。

既存のチャネル別 Webhook 受信処理は維持する。追加するのは、各チャネルで保存された raw データを共通データ型へ変換し、人物同定、プロジェクト/トピック分類、要約、意思決定、TODO 抽出を行う後段処理である。

## 2. 背景

現状の chatapp-gateway は、LINE / Slack / Mail / Teams の Webhook を受け取り、AI エージェントへ処理を委譲するゲートウェイサーバーである。README 上では以下のエンドポイントが定義されている。

| エンドポイント | 役割 |
|---|---|
| `POST /api/line` | LINE Webhook |
| `POST /api/outlook` | Microsoft Graph メール通知 |
| `POST /api/slack` | Slack Events API |
| `POST /api/teams` | Microsoft Teams / Azure Bot message endpoint |

また、Outlook / Slack / Teams 経由で受信した添付ファイルは minOCR 連携により OCR 結果を保存できる。

この既存構造の上に、以下の目的を達成するための共通レイヤーを追加する。

- どのチャネルのどの会話で発生したメッセージかを統一的に扱う
- 同一人物をチャネル横断で紐づける
- メッセージをプロジェクト / トピックへ分類する
- 議論の要約、進捗、決定事項、TODO を継続的に蓄積する
- AI エージェントが必要な文脈を検索・取得できるようにする

## 3. スコープ

### 3.1 MVP で実装する

- `UnifiedConversation` / `UnifiedMessage` への正規化
- `Person` / `Identity` による人物抽象化
- `Project` / `Topic` の基本モデル
- `MessageClassification` による分類結果保存
- `TopicSummary` によるトピック単位の累積要約
- Slack / Teams / Outlook / LINE の sender 情報から Identity を作成
- ルールベース分類と LLM 分類のための入出力形式
- 再処理可能な worker/job 構成

### 3.2 MVP では実装しない

- 完全自動の人物マージ UI
- 複雑な権限管理
- 高度なナレッジグラフ可視化
- Slack Canvas、Teams Wiki などメッセージ以外のリッチコンテンツ統合
- LINE displayName のみを根拠にした自動人物マージ
- LLM 判断のみを根拠にした Person 自動統合

## 4. レイヤー構成

```text
[Channel Webhooks]
  Outlook / Teams / Slack / LINE
        │
        ▼
[Raw Layer]
  channel-specific tables
  outlook_messages / teams_messages / slack_messages / line_messages
        │
        ▼
[Normalized Message Layer]
  unified_conversations
  unified_messages
  unified_attachments
        │
        ▼
[Identity Layer]
  persons
  identities
  identity_merge_candidates
  project_members
        │
        ▼
[Classification Layer]
  projects
  topics
  message_classifications
        │
        ▼
[Knowledge Layer]
  topic_summaries
  decisions
  action_items
        │
        ▼
[Context Retrieval Layer]
  AiProjectContext
```

## 5. 基本方針

### 5.1 Raw データを Source of Truth とする

チャネル別に保存された raw データは原本として保持する。正規化、分類、要約、人物同定は後から改善されるため、すべて再実行可能にする。

### 5.2 チャネル固有処理と意味処理を分離する

Webhook 受信時に直接 LLM 分類や要約を行わない。Webhook ハンドラは raw 保存までを責務とし、正規化以降は worker で実行する。

### 5.3 推定結果は confidence と source を持つ

AI やルールによる推定は誤る可能性がある。人物同定、分類、要約には以下を保持する。

- `confidence`
- `source`
- `reason`
- `createdAt`
- 必要に応じて `verified`

### 5.4 破壊的な自動確定を避ける

特に同一人物判定は誤マージの影響が大きいため、自動マージは強い根拠がある場合に限定する。

## 6. 処理フロー

```text
Webhook 受信
  ↓
チャネル別 raw table に保存
  ↓
normalize_message job を enqueue
  ↓
UnifiedConversation / UnifiedMessage を upsert
  ↓
resolve_identity job を enqueue
  ↓
Identity を作成または既存 Identity に紐付け
  ↓
Person を解決できれば UnifiedMessage.authorPersonId を更新
  ↓
classify_message job を enqueue
  ↓
Project / Topic を分類
  ↓
update_topic_summary job を enqueue
  ↓
TopicSummary / Decision / ActionItem を更新
  ↓
AI 実行時に Context Retrieval が関連文脈を構築
```

## 7. Worker / Job 一覧

| Job | 入力 | 出力 | 冪等性キー |
|---|---|---|---|
| `normalize_message` | raw table + raw id | unified message | `channelType + externalMessageId` |
| `resolve_identity` | unified message id | identity / person link | `messageId + actor role` |
| `classify_message` | unified message id | message classification | `messageId + classifierVersion` |
| `update_topic_summary` | topic id + message id | topic summary revision | `topicId + messageId` |
| `extract_decisions` | message/topic context | decisions | `messageId + extractorVersion` |
| `extract_action_items` | message/topic context | action items | `messageId + extractorVersion` |

## 8. 失敗時の扱い

| 失敗箇所 | 扱い |
|---|---|
| raw 保存失敗 | Webhook 処理としてエラー。既存仕様に従う |
| 正規化失敗 | raw は保持。normalization status を failed とし再実行可能にする |
| Identity 解決失敗 | Message は保存済みにし、authorPersonId は null のまま続行 |
| 分類失敗 | classification を作成せず retry 対象にする |
| 要約失敗 | topic summary は前回版を維持し retry 対象にする |

## 9. 開発順序

1. DB schema 追加
2. `UnifiedConversation` / `UnifiedMessage` の Drizzle schema 実装
3. Slack または Teams から正規化を実装
4. `persons` / `identities` を追加し、author 解決を実装
5. Outlook / LINE の正規化を追加
6. `projects` / `topics` / `message_classifications` を追加
7. ルール分類を実装
8. LLM 分類を追加
9. `topic_summaries` 更新を追加
10. AI エージェント用の `AiProjectContext` 取得 API を追加

## 10. 非機能要件

- 同一 Webhook 再送に対して冪等であること
- raw データから正規化データを再生成できること
- LLM なしでも最低限の保存・正規化が動作すること
- 推定結果を後から再分類・再要約できること
- 外部 ID と内部 ID を混同しないこと
- 個人情報を扱うため、ログには必要以上の本文・メールアドレスを出さないこと
