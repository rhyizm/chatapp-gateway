# 06. Project / Topic 分類・コンテキスト仕様書

## 1. 目的

UnifiedMessage を Project / Topic に分類し、プロジェクトの進捗、議論、決定事項、TODO を AI が文脈として利用できる形式に整理する。

この文書では、分類、要約、知識化、コンテキスト取得の仕様を定義する。

## 2. 基本方針

- Message は直接 Project / Topic を持たず、`message_classifications` を通じて紐づく。
- 分類は履歴として保存し、再分類可能にする。
- LLM だけに任せず、ルール、embedding 検索、LLM を組み合わせる。
- AI に毎回全履歴を渡さず、TopicSummary と直近メッセージを組み合わせる。
- confidence が低い場合は `unknown` とし、無理に分類しない。

## 3. 分類パイプライン

```text
UnifiedMessage
  ↓
事前特徴量作成
  - channelType
  - conversation
  - authorPerson
  - text
  - subject
  - attachments/OCR
  ↓
Rule Classifier
  ↓ unknown の場合
Embedding Candidate Search
  ↓
LLM Classifier
  ↓
MessageClassification 保存
  ↓
TopicSummary 更新
```

## 4. 分類対象

分類対象は `unified_messages` のうち、以下を満たすもの。

- `normalizationStatus = normalized`
- `text` または attachment/OCR text が存在する
- bot のシステム通知ではない、または処理対象として明示されている

## 5. ClassificationResult

```ts
type ClassificationResult = {
  messageId: string;
  projectId: string | null;
  topicId: string | null;
  shouldCreateTopic: boolean;
  proposedTopicTitle?: string;
  confidence: number;
  source: "rule" | "embedding" | "llm" | "human";
  reason: string;
  evidenceMessageIds: string[];
  classifierVersion: string;
};
```

## 6. Rule Classifier

最初にルールで分類する。ルール分類は高精度なものに限定する。

### 6.1 ProjectRoutingRule

```ts
type ProjectRoutingRule = {
  id: string;
  projectId: string;
  topicId?: string | null;

  channelType?: ChannelType;
  conversationId?: string;
  conversationExternalId?: string;
  emailTo?: string;
  emailFromDomain?: string;
  subjectIncludes?: string;
  keywordIncludes?: string[];
  authorPersonId?: string;

  confidence: number;
  enabled: boolean;
};
```

### 6.2 ルール例

| 条件 | 分類 |
|---|---|
| Slack channel `C123` | Project `chatapp-gateway` |
| Teams channel `General` in Team X | Project X |
| Outlook subject に `[KICHO]` | Project `kicho-ai` |
| email to `billing@example.com` | Topic `請求関連` |
| author が特定顧客担当者 | 顧客案件 Project 候補 |

## 7. Embedding Candidate Search

ルールで確定しない場合、以下を embedding 検索して候補を絞る。

- Project name / description / aliases
- Topic title / description / aliases
- 最新 TopicSummary
- 過去の類似 Message

### 7.1 候補数

LLM に渡す候補は多すぎないようにする。

```text
project candidates: 最大 5
既存 topic candidates: 最大 10
similar messages: 最大 10
```

## 8. LLM Classifier

LLM は候補から選択する。全 Project / Topic から自由に選ばせない。

### 8.1 入力

```ts
type LlmClassificationInput = {
  message: {
    id: string;
    channelType: ChannelType;
    conversationTitle?: string | null;
    subject?: string | null;
    text: string;
    sentAt: string;
    author?: {
      personId?: string | null;
      displayName?: string | null;
      projectRoles?: { projectId: string; role: string }[];
    };
  };
  candidates: {
    projects: {
      id: string;
      name: string;
      description?: string | null;
      aliases: string[];
    }[];
    topics: {
      id: string;
      projectId: string;
      title: string;
      summary?: string | null;
      status: string;
    }[];
    similarMessages: {
      id: string;
      projectId?: string | null;
      topicId?: string | null;
      text: string;
    }[];
  };
};
```

### 8.2 出力

```ts
type LlmClassificationOutput = {
  projectId: string | null;
  topicId: string | null;
  decision: "existing_topic" | "new_topic" | "unknown";
  proposedTopicTitle?: string;
  confidence: number;
  reason: string;
  evidenceMessageIds: string[];
};
```

### 8.3 unknown の基準

以下の場合は `unknown` を返す。

- 候補 Project / Topic のどれにも明確に属さない
- メッセージが雑談またはシステム通知である
- 文脈不足で判断できない
- confidence が 0.6 未満

## 9. Topic 作成ルール

LLM が `new_topic` を返した場合でも、即時作成は条件付きにする。

### 9.1 自動作成可

- projectId が高 confidence で決まっている
- proposedTopicTitle が具体的
- confidence >= 0.85
- 同名または類似 Topic が存在しない

### 9.2 候補止まり

- confidence < 0.85
- projectId が不明
- title が曖昧
- 既存 Topic と重複の可能性がある

## 10. MessageClassification 保存ルール

- 新しい classification を作成する前に、同じ message の既存 `isActive = true` を false にする。
- `source = human` は最も優先する。
- 再分類時は `classifierVersion` を更新する。
- `reason` には短い説明を保存する。

## 11. TopicSummary 更新

分類済み Message は TopicSummary 更新対象となる。

### 11.1 TopicState

```ts
type TopicState = {
  topicId: string;
  projectId: string;
  title: string;
  summary: string;
  currentStatus: string;
  latestProgress: string[];
  decisions: string[];
  actionItems: string[];
  openQuestions: string[];
  risks: string[];
  lastMessageAt: string;
  sourceMessageIds: string[];
};
```

### 11.2 更新入力

```ts
type TopicSummaryUpdateInput = {
  previousSummary?: TopicSummary | null;
  newMessages: UnifiedMessage[];
  existingDecisions: Decision[];
  existingActionItems: ActionItem[];
};
```

### 11.3 更新出力

```ts
type TopicSummaryUpdateOutput = {
  summary: string;
  currentStatus?: string | null;
  latestProgress: string[];
  openQuestions: string[];
  decisions: string[];
  actionItems: string[];
  risks: string[];
  sourceMessageIds: string[];
};
```

## 12. Decision 抽出

Decision は、明確に合意・採用・確定した内容のみ抽出する。

### 12.1 Decision 例

```json
{
  "title": "Outlook subscription renewal は 6 時間ごとに実行する",
  "detail": "Graph subscription の失効を避けるため、外部スケジューラから /renew を 6h ごとに叩く方針。",
  "confidence": 0.92
}
```

### 12.2 抽出しないもの

- 単なる提案
- 未回答の質問
- 個人の意見
- 冗談や雑談

## 13. ActionItem 抽出

ActionItem は、誰かが実行すべき作業として抽出する。

```ts
type ExtractedActionItem = {
  title: string;
  detail?: string | null;
  assigneePersonId?: string | null;
  requesterPersonId?: string | null;
  dueDate?: string | null;
  confidence: number;
  sourceMessageIds: string[];
};
```

### 13.1 Person 解決との関係

担当者名がメッセージ内で言及されている場合、`persons` / `identities` / `message_mentions` を使って `assigneePersonId` を推定する。

confidence が低い場合は assignee を null にする。

## 14. AiProjectContext

AI エージェントに渡す文脈は、以下の形で構築する。

```ts
type AiProjectContext = {
  project: {
    id: string;
    name: string;
    description?: string | null;
  };
  relevantTopics: {
    topic: {
      id: string;
      title: string;
      status: string;
    };
    summary?: TopicSummary | null;
    participants: {
      personId: string;
      displayName: string;
      roleInProject?: string | null;
    }[];
    recentMessages: {
      id: string;
      channelType: ChannelType;
      conversationTitle?: string | null;
      authorName?: string | null;
      sentAt: string;
      text: string;
      permalink?: string | null;
    }[];
  }[];
  decisions: Decision[];
  actionItems: ActionItem[];
};
```

## 15. Context Retrieval

### 15.1 入力

```ts
type ContextRetrievalInput = {
  query?: string;
  projectId?: string;
  topicId?: string;
  conversationId?: string;
  messageId?: string;
  maxTopics?: number;
  maxRecentMessagesPerTopic?: number;
};
```

### 15.2 取得順序

1. 明示 projectId / topicId があれば優先
2. messageId / conversationId から関連 classification を取得
3. query があれば embedding 検索で関連 Topic を取得
4. TopicSummary 最新版を取得
5. 直近 Message を取得
6. Decision / ActionItem を取得
7. 参加者 Person / ProjectMember を取得

## 16. AI に渡すテキスト例

```text
Project: chatapp-gateway
Topic: Teams連携
Status: in_progress

Summary:
Teams の /api/teams endpoint は実装済み。Azure Bot の Messaging endpoint 設定と Teams app package のアップロードが必要。

Recent Progress:
- teams_messages に投稿保存する流れを追加
- teams_attachments と teams_conversation_refs を保存対象にした

Open Questions:
- RSC 権限同意が完了しているか

Participants:
- 田中 太郎: developer
- 佐藤 花子: reviewer

Recent Messages:
[2026-07-05 Slack #dev] 田中 太郎: ...
[2026-07-06 Teams General] 佐藤 花子: ...
```

## 17. 再分類・再要約

分類や要約は後から改善される前提で、以下を用意する。

```text
POST /api/admin/messages/:id/reclassify
POST /api/admin/topics/:id/resummarize
POST /api/admin/projects/:id/rebuild-context
```

### 17.1 再分類時

- 既存 classification を削除しない
- 新しい classification を作成し `isActive = true` にする
- 旧 classification は `isActive = false`

### 17.2 再要約時

- 対象 Topic の active messages を取得
- TopicSummary を full rebuild
- 既存最新版の `validTo` を更新
- 新しい TopicSummary を作成

## 18. Prompt 管理

LLM を使う処理は prompt version を持つ。

推奨ファイル:

```text
prompts/classify-message.v1.md
prompts/update-topic-summary.v1.md
prompts/extract-decisions.v1.md
prompts/extract-action-items.v1.md
prompts/resolve-identity-candidate.v1.md
```

出力は JSON schema で検証する。検証に失敗した場合は retry または failed とする。

## 19. テスト観点

- 明確な Slack channel routing rule で project が決まる
- ルールで決まらない message が LLM 分類に進む
- confidence が低い場合は unknown になる
- new_topic が高 confidence の場合のみ Topic 作成される
- 同じ message を再分類しても履歴が残る
- TopicSummary が差分更新される
- full rebuild で TopicSummary を再生成できる
- AiProjectContext が summary / recent messages / decisions / action items を含む
