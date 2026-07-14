# 07. 実装プラン: Cross-Channel Context Layer

仕様書 01〜06 と既存コード（`src/lib/db/schema.ts`、OCR queue、各 Webhook ルート）を踏まえた実装プラン。

## 0. 既存コードとの整合ポイント

| 項目 | 現状 | 方針 |
|---|---|---|
| raw tables | `line_messages` / `outlook_messages` / `slack_messages` / `teams_messages` + 各 attachments が実装済み | 変更しない（仕様 03-§17 どおり） |
| `projects` テーブル | 既に存在（`tenant_projects` と連携、AI ツール `switchCurrentProject` 等が参照） | **既存テーブルを拡張**（`description` / `aliases_json` / `status` カラム追加）。新設しない |
| `users` テーブル | LINE ユーザー中心の既存概念 | `persons` は別テーブルとして新設。`users` とのマッピングは将来課題（プラン外） |
| Job 実行基盤 | `ocr_results` テーブル + `processOcrQueue()` を `setInterval` でポーリング | 同じパターンを踏襲。汎用 `context_jobs` テーブル + poller を新設 |
| DB | libsql + Drizzle。配列は text JSON | 仕様 03-§18 と一致。そのまま |
| 冪等性キー | raw 側: Slack=event_id、Teams=独自id、Outlook=Graph id、LINE=独自id | unified 側の stable key は仕様 04-§10 どおり合成キーで unique 制約 |

## 1. フェーズ構成

依存関係順に 7 フェーズ。各フェーズ単独でマージ・デプロイ可能にする。

```text
Phase 1  schema + job 基盤
Phase 2  正規化 (Slack → Teams → Outlook → LINE)
Phase 3  Identity Resolution
Phase 4  分類 (rule → LLM)
Phase 5  TopicSummary / Decision / ActionItem
Phase 6  Context Retrieval API
Phase 7  Backfill + 管理 API
```

### Phase 1: DB schema + job 基盤

**新規ファイル**

```text
src/lib/context/types.ts            # ChannelType, ConversationLevel 等の enum・共通型
src/lib/db/schema.ts                # テーブル追加（既存ファイルに追記）
src/lib/db/contextJobs.ts           # job enqueue / claim / complete / fail
src/lib/context/jobs/processQueue.ts # 汎用 job poller（OCR queue と同型）
```

**追加テーブル**（仕様 03 §3〜§16 のとおり）

`unified_conversations`, `unified_messages`, `unified_attachments`, `persons`, `identities`, `identity_merge_candidates`, `project_members`, `topics`, `message_classifications`, `topic_summaries`, `decisions`, `action_items`, `project_routing_rules`（仕様 06-§6.1）

これに加えて job 管理用:

```ts
export const contextJobs = sqliteTable("context_jobs", {
  id: text("id").primaryKey(),
  jobType: text("job_type", {
    enum: ["normalize_message", "resolve_identity", "classify_message",
           "update_topic_summary", "extract_decisions", "extract_action_items"],
  }).notNull(),
  payload: text("payload").notNull(),           // JSON
  idempotencyKey: text("idempotency_key").notNull(),
  status: text("status", { enum: ["pending", "processing", "completed", "failed"] })
    .notNull().default("pending"),
  retryCount: integer("retry_count").notNull().default(0),
  errorMessage: text("error_message"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  completedAt: text("completed_at"),
}, (t) => ({
  idempotencyUniq: uniqueIndex("context_jobs_idempotency_uniq").on(t.jobType, t.idempotencyKey),
  statusIdx: index("context_jobs_status_idx").on(t.status),
}));
```

- `projects` 拡張 migration: `description`, `aliases_json`（default `[]`）, `status`（default `active`）を追加
- unified_messages の stable key は `stable_key` カラム（`channelType:workspaceId:tenantId:externalMessageId`）を持たせ unique にする（仕様 03-§5 備考の解決策）
- JSON parse/stringify は `src/lib/db/` 各アクセサ内に閉じ込める（仕様 03-§18）
- poller は `src/index.ts` に `CONTEXT_LAYER_ENABLED === "true"` で `setInterval` 登録（OCR と同型）

**完了条件**: migration 適用、enqueue → poll → complete の空 job が回る。

### Phase 2: 正規化

**新規ファイル**

```text
src/lib/context/normalizers/types.ts     # ChannelNormalizer interface（仕様 04-§13）
src/lib/context/normalizers/slack.ts
src/lib/context/normalizers/teams.ts
src/lib/context/normalizers/outlook.ts
src/lib/context/normalizers/line.ts
src/lib/context/jobs/normalizeMessage.ts # job handler
src/lib/db/unifiedConversations.ts       # stable key upsert
src/lib/db/unifiedMessages.ts
src/lib/db/unifiedAttachments.ts
```

**enqueue ポイント**（raw 保存直後、既存コードに1行ずつ追加）

| チャネル | 挿入箇所 |
|---|---|
| Slack | `src/lib/db/slackMessages.ts` `upsertSlackMessage` 末尾 |
| Teams | `src/lib/db/teamsMessages.ts` の upsert 末尾 |
| Outlook | `src/lib/db/outlookMessages.ts` の insert 末尾 |
| LINE | `src/lib/db/lineMessages.ts` の insert 末尾 |

**チャネル別マッピング**（仕様 04-§5・§6 のとおり。raw カラムとの対応）

| unified | Slack raw | Teams raw | Outlook raw | LINE raw |
|---|---|---|---|---|
| conversation space externalId | `teamId:channelId` | `teamId:channelId` | —（thread のみ） | `sourceId` |
| conversation thread externalId | `teamId:channelId:threadTs`（無ければ ts） | `teamId:channelId:rootMessageId` | `conversationId` | —（space のみ） |
| externalMessageId | `ts` | `messageId` | `id`（Graph id） | `id` |
| parentMessageId | `threadTs != ts` の場合 | `replyToId` | null（MVP） | null |
| text | `text` | `text` | `bodyContent` からタグ除去 | `text` |
| ActorCandidate | `userId`（+ teamId） | `fromUserId` / `fromName` / tenantId | `fromAddress` / `fromName` | `lineUserId` |

- Outlook 本文クリーニング（HTML タグ除去、引用除去 best effort）は `src/lib/context/normalizers/outlookBodyCleaner.ts` に分離し単体テスト対象にする
- attachment は raw attachments テーブル → `unified_attachments`。`ocr_results` の `summary` / `result` があれば `extractedText` に反映
- 実装順: **Slack → Teams → Outlook → LINE**（仕様 01-§9 のとおり Slack を先行、Outlook はクリーニングが重いため後）

**完了条件**: 仕様 04-§14 のテスト観点（二重 normalize で重複しない、thread 親子関係、等）を通す。

### Phase 3: Identity Resolution

**新規ファイル**

```text
src/lib/context/identity/resolveIdentity.ts   # job handler
src/lib/context/identity/autoMergeRules.ts    # 仕様 05-§6 のルール表
src/lib/context/identity/mergeCandidates.ts   # 候補生成（pair 正規化 A<B）
src/lib/db/persons.ts
src/lib/db/identities.ts
src/lib/db/identityMergeCandidates.ts
```

**実装ルール（仕様 05 の要点）**

- Identity upsert キー: `channelType + workspaceId + tenantId + externalUserId`、fallback `channelType + email`
- 自動マージは email / AAD id 一致のみ（confidence 0.98〜1.0, verified=true, source=rule）
- displayName・username・LINE 表示名・LLM 判断は `identity_merge_candidates` 止まり
- `verified = true` の Identity の `personId` は自動で書き換えない
- Person 新規作成は仕様 05-§10（displayName > email > username > externalUserId の優先順）
- 解決後 `unified_messages.authorIdentityId` / `authorPersonId` を更新し、`classify_message` を enqueue
- Slack profile email は `users.info` API 呼び出しが必要 → MVP では Bolt の event に含まれる範囲のみ。email 取得 enrichment は後続 job として任意実装

LLM による候補理由付け（仕様 05-§13）は Phase 4 の LLM 基盤導入後に追加。

**完了条件**: 仕様 05-§20 のテスト観点を通す。

### Phase 4: 分類

**新規ファイル**

```text
src/lib/context/classify/ruleClassifier.ts
src/lib/context/classify/llmClassifier.ts
src/lib/context/classify/classifyMessage.ts   # job handler（rule → LLM のパイプライン）
src/lib/db/projectRoutingRules.ts
src/lib/db/topics.ts
src/lib/db/messageClassifications.ts
prompts/classify-message.v1.md
```

- Rule Classifier: `project_routing_rules` を評価（channel/conversation/emailTo/subjectIncludes/keyword）。既存の `src/config/slackChannels.ts` / `teamsChannels.ts` の channel→用途マッピングを初期ルールの seed に流用する
- LLM Classifier: 既存の `@unified-llm/core`（`src/lib/ai/` で使用中のパターン）を利用。入出力は仕様 06-§8、JSON schema 検証、失敗時 retry
- **Embedding Candidate Search（仕様 06-§7）は MVP スコープ外とし、候補は「全 active project + 対象 project の active topics（上限 5/10）」を direct query で渡す。**embedding 基盤（テーブル・モデル選定）は Phase 8 として別プランに切り出す
- Topic 自動作成は仕様 06-§9 の条件（confidence >= 0.85 かつ title 具体的 かつ 重複なし）
- classification 保存時に既存 `isActive=true` を false 化。`source=human` は上書きしない
- 分類確定時に `update_topic_summary` を enqueue

**完了条件**: 仕様 06-§19 の分類系テスト観点を通す。

### Phase 5: TopicSummary / Decision / ActionItem

**新規ファイル**

```text
src/lib/context/summarize/updateTopicSummary.ts  # job handler（差分更新）
src/lib/context/summarize/extractDecisions.ts
src/lib/context/summarize/extractActionItems.ts
src/lib/db/topicSummaries.ts                     # validFrom/validTo 版管理
src/lib/db/decisions.ts
src/lib/db/actionItems.ts
prompts/update-topic-summary.v1.md
prompts/extract-decisions.v1.md
prompts/extract-action-items.v1.md
```

- 差分更新: 前回 summary + 新規メッセージのみを LLM に渡す（仕様 06-§11.2）
- 版管理: 最新版 `validTo=null`、更新時に旧版の `validTo` を埋めて新版 insert
- full rebuild 用に `sourceMessageIds` を保持
- Decision は「明確な合意のみ」、ActionItem の assignee は低 confidence なら null（仕様 06-§12・§13）
- 要約失敗時は前回版を維持し retry（仕様 01-§8）

### Phase 6: Context Retrieval API

**新規ファイル**

```text
src/lib/context/retrieval/buildProjectContext.ts  # AiProjectContext 構築（仕様 06-§14・§15）
src/lib/context/retrieval/renderContextText.ts    # AI に渡すテキスト整形（仕様 06-§16）
src/routes/context.ts                              # GET /api/context
```

- 取得順序は仕様 06-§15.2（明示 ID > classification 逆引き > query。query の embedding 検索は Phase 8 まで title/alias の LIKE 検索で代替）
- 既存 AI エージェント（`callOrchestratorAgent` 等）から `buildProjectContext` を呼べる形で export するのが本命。HTTP API はデバッグ・外部利用用

### Phase 7: Backfill + 管理 API

**新規ファイル**

```text
scripts/backfillContextLayer.ts        # raw ids 列挙 → normalize_message enqueue
src/routes/admin/context.ts
```

管理 API（仕様 05-§19 + 06-§17）:

```text
GET  /api/admin/context/identity/candidates
POST /api/admin/context/identity/candidates/:id/approve
POST /api/admin/context/identity/candidates/:id/reject
POST /api/admin/context/identity/unlink          # 誤マージ解除（authorPersonId 再計算含む）
POST /api/admin/context/messages/:id/reclassify
POST /api/admin/context/topics/:id/resummarize   # full rebuild
```

- backfill は channel 単位・件数上限付きで実行、upsert により何度でも安全に再実行可能
- 誤マージ解除（仕様 05-§18）: personId null 化 → 該当 Identity の全 message の `authorPersonId` 再計算 → audit log

## 2. スコープ外（別プランに切り出し）

- Embedding Candidate Search 基盤（Phase 8 候補。テーブル設計・埋め込みモデル選定が必要）
- LLM による identity 候補理由付け（Phase 3 の拡張）
- `message_mentions` テーブル（仕様 04-§7.3 で将来対応と明記）
- 人物マージ UI、`users` ↔ `persons` 統合

## 3. テスト方針

現状 `"test": "echo \"No tests yet...\""` のため、Phase 1 で **vitest を導入**する。

- 純粋ロジック（normalizer のマッピング、Outlook body cleaner、auto-merge 判定、rule classifier）を単体テスト
- DB 依存テストは libsql の `:memory:` + migration 適用で実施
- LLM 呼び出しはモック。prompt の JSON schema 検証ロジック自体をテスト
- 各フェーズの完了条件 = 仕様書の「テスト観点」節をテストケース化したものが green

## 4. 環境変数

```text
CONTEXT_LAYER_ENABLED=true        # poller 起動
CONTEXT_POLL_INTERVAL_MS=15000
CONTEXT_LLM_ENABLED=true          # false なら Phase 2〜3 まで（正規化 + rule 分類）で動作
CONTEXT_JOB_MAX_RETRIES=3
```

LLM なしでも保存・正規化が動く構成（仕様 01-§10）は `CONTEXT_LLM_ENABLED=false` で担保する。

## 5. 見積り目安

| Phase | 規模感 |
|---|---|
| 1 | schema 13 テーブル + job 基盤。migration 1 本 |
| 2 | normalizer 4 本。最大ボリューム。Slack/Teams 先行で分割 PR 可 |
| 3 | ルール実装中心。LLM 不要 |
| 4 | prompt 設計 + パイプライン。embedding 除外により縮小済み |
| 5 | prompt 3 本 + 版管理ロジック |
| 6 | query 組み立て中心。小 |
| 7 | script + admin route。小 |
