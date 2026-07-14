# 03. データ型・DBスキーマ仕様書

## 1. 目的

Cross-Channel Context Layer で追加する TypeScript 型、DB テーブル、制約、インデックスを定義する。実装時はこの文書を基準に Drizzle schema と migration を作成する。

## 2. Enum

```ts
export const channelTypes = ["outlook", "teams", "slack", "line"] as const;
export type ChannelType = typeof channelTypes[number];

export const conversationLevels = ["space", "thread"] as const;
export type ConversationLevel = typeof conversationLevels[number];

export const classificationSources = ["rule", "embedding", "llm", "human"] as const;
export type ClassificationSource = typeof classificationSources[number];

export const topicStatuses = ["open", "in_progress", "blocked", "resolved", "archived"] as const;
export type TopicStatus = typeof topicStatuses[number];
```

## 3. MVP テーブル一覧

| テーブル | 目的 |
|---|---|
| `unified_conversations` | チャネル横断の会話単位 |
| `unified_messages` | チャネル横断のメッセージ |
| `unified_attachments` | チャネル横断の添付ファイル |
| `persons` | アプリ内の同一人物 |
| `identities` | チャネル上の外部アカウント |
| `identity_merge_candidates` | 同一人物候補 |
| `projects` | プロジェクト |
| `project_members` | プロジェクト参加者 |
| `topics` | プロジェクト内トピック |
| `message_classifications` | メッセージ分類結果 |
| `topic_summaries` | トピック要約 |
| `decisions` | 決定事項 |
| `action_items` | TODO / タスク |

## 4. unified_conversations

```ts
type UnifiedConversation = {
  id: string;
  channelType: ChannelType;
  conversationType: string;
  level: "space" | "thread";

  externalId: string;
  externalWorkspaceId?: string | null;
  externalTenantId?: string | null;
  parentConversationId?: string | null;

  title?: string | null;
  description?: string | null;
  permalink?: string | null;

  createdAt: string;
  updatedAt: string;
};
```

### カラム

| カラム | 型 | 必須 | 説明 |
|---|---|---:|---|
| `id` | text | ✅ | 内部 ID |
| `channel_type` | text | ✅ | `outlook` / `teams` / `slack` / `line` |
| `conversation_type` | text | ✅ | `slack_channel` など |
| `level` | text | ✅ | `space` / `thread` |
| `external_id` | text | ✅ | チャネル側の会話 ID |
| `external_workspace_id` | text | | Slack workspace など |
| `external_tenant_id` | text | | Microsoft tenant など |
| `parent_conversation_id` | text | | 親 conversation |
| `title` | text | | 表示名 |
| `description` | text | | 説明 |
| `permalink` | text | | 外部画面 URL |
| `created_at` | text | ✅ | 作成日時 |
| `updated_at` | text | ✅ | 更新日時 |

### 制約・インデックス

- unique: `(channel_type, external_workspace_id, external_tenant_id, external_id)`
- index: `(channel_type, conversation_type)`
- index: `(parent_conversation_id)`

## 5. unified_messages

```ts
type UnifiedMessage = {
  id: string;
  channelType: ChannelType;
  conversationId: string;

  externalMessageId: string;
  externalThreadId?: string | null;
  parentMessageId?: string | null;

  authorIdentityId?: string | null;
  authorPersonId?: string | null;

  subject?: string | null;
  text: string;
  html?: string | null;

  sentAt: string;
  receivedAt: string;
  editedAt?: string | null;
  deletedAt?: string | null;

  permalink?: string | null;

  rawSourceTable: string;
  rawSourceId: string;
  rawPayloadJson?: unknown | null;

  normalizationStatus: "pending" | "normalized" | "failed";
  normalizationError?: string | null;

  createdAt: string;
  updatedAt: string;
};
```

### 主要制約

- unique: `(channel_type, external_message_id)`  
  ただし Slack など workspace が必要な場合は `(channel_type, external_workspace_id, external_message_id)` 相当の stable key を別途保存して unique にする。
- index: `(conversation_id, sent_at)`
- index: `(author_person_id, sent_at)`
- index: `(raw_source_table, raw_source_id)`
- index: `(normalization_status)`

### 備考

- `text` は AI が読むための本文。HTML や引用除去前の本文は `html` または raw layer に残す。
- `authorPersonId` は後から埋まるため nullable。
- `rawPayloadJson` は最小限にする。原本は raw layer を参照する。

## 6. unified_attachments

```ts
type UnifiedAttachment = {
  id: string;
  messageId: string;
  channelType: ChannelType;

  externalAttachmentId?: string | null;
  filename?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  storagePath?: string | null;

  ocrResultId?: string | null;
  extractedText?: string | null;

  rawSourceTable?: string | null;
  rawSourceId?: string | null;

  createdAt: string;
  updatedAt: string;
};
```

### インデックス

- index: `(message_id)`
- index: `(ocr_result_id)`
- unique: `(channel_type, external_attachment_id)` は externalAttachmentId が安定しているチャネルのみ適用する。

## 7. persons

```ts
type Person = {
  id: string;
  displayName: string;
  canonicalEmail?: string | null;
  aliases: string[];
  organization?: string | null;
  role?: string | null;
  createdAt: string;
  updatedAt: string;
};
```

### カラム

| カラム | 型 | 必須 | 説明 |
|---|---|---:|---|
| `id` | text | ✅ | 内部 ID |
| `display_name` | text | ✅ | 表示名 |
| `canonical_email` | text | | 代表メールアドレス |
| `aliases_json` | text | ✅ | JSON array |
| `organization` | text | | 所属 |
| `role` | text | | 一般的な役割 |
| `created_at` | text | ✅ | 作成日時 |
| `updated_at` | text | ✅ | 更新日時 |

### インデックス

- index: `(canonical_email)`
- index: `(display_name)`

## 8. identities

```ts
type Identity = {
  id: string;
  personId?: string | null;

  channelType: ChannelType;
  externalUserId?: string | null;
  externalWorkspaceId?: string | null;
  externalTenantId?: string | null;

  email?: string | null;
  displayName?: string | null;
  username?: string | null;

  confidence: number;
  verified: boolean;
  source: "system" | "rule" | "llm" | "human";

  createdAt: string;
  updatedAt: string;
};
```

### 制約・インデックス

- unique: `(channel_type, external_workspace_id, external_tenant_id, external_user_id)` where external_user_id is not null
- index: `(person_id)`
- index: `(email)`
- index: `(display_name)`
- check: `confidence >= 0 and confidence <= 1`

## 9. identity_merge_candidates

```ts
type IdentityMergeCandidate = {
  id: string;
  identityAId: string;
  identityBId: string;
  suggestedPersonId?: string | null;
  score: number;
  reason: string;
  evidenceJson?: unknown;
  status: "pending" | "approved" | "rejected" | "auto_merged";
  createdAt: string;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
};
```

### ルール

- 同じ pair の候補を重複作成しない。
- `identityAId < identityBId` のように正規化して unique pair を作る。

## 10. projects

```ts
type Project = {
  id: string;
  name: string;
  description?: string | null;
  aliases: string[];
  status: "active" | "paused" | "completed" | "archived";
  createdAt: string;
  updatedAt: string;
};
```

### インデックス

- unique: `(name)`
- index: `(status)`

## 11. project_members

```ts
type ProjectMember = {
  id: string;
  projectId: string;
  personId: string;
  role: "owner" | "developer" | "designer" | "reviewer" | "client" | "stakeholder" | "unknown";
  confidence: number;
  source: "manual" | "rule" | "llm";
  createdAt: string;
  updatedAt: string;
};
```

### 制約

- unique: `(project_id, person_id)`

## 12. topics

```ts
type Topic = {
  id: string;
  projectId: string;
  title: string;
  description?: string | null;
  aliases: string[];
  status: "open" | "in_progress" | "blocked" | "resolved" | "archived";
  createdAt: string;
  updatedAt: string;
};
```

### インデックス

- index: `(project_id, status)`
- unique: `(project_id, title)` は厳密すぎる場合があるため MVP では任意。

## 13. message_classifications

```ts
type MessageClassification = {
  id: string;
  messageId: string;
  projectId?: string | null;
  topicId?: string | null;

  confidence: number;
  source: "rule" | "embedding" | "llm" | "human";
  classifierVersion: string;
  reason?: string | null;
  evidenceMessageIds: string[];

  isActive: boolean;
  createdAt: string;
};
```

### ルール

- 同一 message に複数 classification を許可する。
- 現在有効な分類は `isActive = true` の最新レコード。
- 人間修正は `source = human` とする。

### インデックス

- index: `(message_id, is_active)`
- index: `(project_id, topic_id)`
- index: `(classifier_version)`

## 14. topic_summaries

```ts
type TopicSummary = {
  id: string;
  topicId: string;
  summary: string;
  currentStatus?: string | null;
  latestProgress: string[];
  openQuestions: string[];
  decisions: string[];
  actionItems: string[];
  risks: string[];
  sourceMessageIds: string[];
  summaryVersion: string;
  validFrom: string;
  validTo?: string | null;
  createdAt: string;
};
```

### ルール

- 最新版は `validTo is null`。
- 差分更新時は既存最新版の `validTo` を埋め、新しい版を作る。
- full rebuild 可能にするため `sourceMessageIds` を保持する。

## 15. decisions

```ts
type Decision = {
  id: string;
  projectId: string;
  topicId?: string | null;
  title: string;
  detail?: string | null;
  decidedAt?: string | null;
  decidedByPersonId?: string | null;
  sourceMessageIds: string[];
  confidence: number;
  createdAt: string;
  updatedAt: string;
};
```

## 16. action_items

```ts
type ActionItem = {
  id: string;
  projectId: string;
  topicId?: string | null;
  title: string;
  detail?: string | null;
  assigneePersonId?: string | null;
  requesterPersonId?: string | null;
  dueDate?: string | null;
  status: "open" | "in_progress" | "done" | "blocked" | "cancelled";
  sourceMessageIds: string[];
  confidence: number;
  createdAt: string;
  updatedAt: string;
};
```

## 17. Migration 方針

1. 既存 raw tables は変更しない。
2. 新規テーブルを追加する。
3. `unified_messages` から raw table へ戻れるように `raw_source_table` / `raw_source_id` を必須にする。
4. 既存データの backfill は worker で行う。
5. backfill は何度実行しても重複しないように unique 制約と upsert を使う。

## 18. JSON カラム方針

SQLite / libsql を前提に、配列や構造化情報は text JSON として保存する。

対象:

- aliases
- evidenceMessageIds
- sourceMessageIds
- latestProgress
- openQuestions
- decisions
- actionItems
- risks
- evidenceJson

実装時は parse / stringify を DB access layer に閉じ込める。
