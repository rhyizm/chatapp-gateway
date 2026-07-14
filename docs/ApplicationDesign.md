# chatapp-gateway 全体設計書

## 1. 目的

`chatapp-gateway` は、LINE / Slack / Microsoft Teams / Outlook から届くメッセージや通知を受け取り、必要に応じて AI エージェント、OCR、Cross-Channel Context Layer へ橋渡しするゲートウェイアプリケーションである。

本設計書は、個別チャネルの接続手順ではなく、アプリケーション全体の構造、主要レイヤー、データの流れ、拡張方針を示す上位設計書として位置付ける。

個別チャネルのセットアップは以下を参照する。

- [LINE 接続手順](./LINE.md)
- [Slack 接続手順](./Slack.md)
- [Teams 接続手順](./Teams.md)
- [Outlook 接続手順](./Outlook.md)

## 2. アプリケーション全体像

```text
[External Channels]
  LINE / Slack / Teams / Outlook
        |
        v
[Webhook/API Layer]
  /api/line
  /api/slack
  /api/teams
  /api/outlook
        |
        +--------------------------+
        |                          |
        v                          v
[Raw Persistence Layer]      [Immediate AI Response]
  line_messages              channel-specific agents
  slack_messages             LINE reply / Slack reply / Teams reply
  teams_messages
  outlook_messages
        |
        +--------------------------+
        |                          |
        v                          v
[OCR Layer]                 [Cross-Channel Context Layer]
  ocr_results                 unified_conversations
  minOCR integration           unified_messages
                              persons / identities
                              projects / topics
                              classifications / summaries
        |
        v
[Context Retrieval / Admin APIs]
  /api/context
  /api/admin/context
  /api/admin/outlook/subscriptions
```

このアプリケーションは、チャネル固有の受信処理を維持しながら、後段で共通の文脈データへ正規化する構成を取る。Webhook 受信時にすべての意味処理を同期実行せず、raw 保存、OCR、正規化、人物同定、分類、要約を分離する。

## 3. 実行基盤

メインの HTTP アプリケーションは Hono で構成され、`src/index.ts` で各ルートを登録する。

主要ルート:

| パス | 役割 |
|---|---|
| `POST /api/line` | LINE Messaging API Webhook |
| `POST /api/slack` | Slack Events API |
| `POST /api/teams` | Microsoft Teams / Azure Bot endpoint |
| `POST /api/outlook` | Microsoft Graph Change Notification |
| `GET /api/context` | AI 用プロジェクト文脈取得 |
| `/api/admin/outlook/subscriptions` | Outlook subscription 管理 |
| `/api/admin/context` | Context Layer 管理 |

ローカル開発では `npm run dev:7071`、ビルド済み実行では `npm run start` を使う。環境変数は `local.settings.json` の `Values` から読み込まれる。

## 4. 外部チャネル連携

### 4.1 LINE

LINE Messaging API の Webhook を `/api/line` で受信する。署名検証後、ユーザー発話を保存し、AI エージェントの応答を LINE reply / push API で返す。

主な責務:

- LINE Webhook 署名検証
- LINE ユーザー、グループ、ルーム単位のメッセージ保存
- ユーザーごとの利用制限やモード制御
- AI 応答の reply / push

### 4.2 Slack

Slack Events API を `/api/slack` で受信する。Slack Bolt App を利用し、チャンネルごとの設定に応じて通常 AI 応答または Codex 連携を行う。

主な責務:

- Slack request 署名検証
- `message.*` event の受信
- Slack message / attachment の保存
- チャンネル別の応答モード制御
- Slack thread と Codex thread の対応付け

### 4.3 Teams

Microsoft Teams / Azure Bot からの Activity を `/api/teams` で受信する。RSC 権限がある場合、mention なしのチャンネル投稿も保存し、mention 時には Microsoft 365 Retrieval API などを使って応答する。

主な責務:

- Bot Framework Activity の受信
- Teams message / attachment / conversation reference の保存
- mention 判定
- Microsoft 365 delegated token を使った Retrieval API 呼び出し
- Teams への返信

### 4.4 Outlook

Microsoft Graph Change Notification を `/api/outlook` で受信する。通知から対象メッセージを Graph API で取得し、本文と添付ファイルを保存する。

主な責務:

- Graph subscription validation token への応答
- `outlook_subscriptions` による監視対象管理
- Graph message / attachment の取得
- Outlook message / attachment の保存
- subscription の登録、更新、削除、再作成

## 5. データ永続化方針

DB schema は `src/lib/db/schema.ts` に集約され、Drizzle ORM で定義される。migration は `drizzle/` 配下で管理する。

データは大きく以下の層に分かれる。

| 層 | 主なテーブル | 役割 |
|---|---|---|
| 既存アプリ層 | `users`, `threads`, `projects`, `tenants` | ユーザー、会話履歴、プロジェクト、テナント管理 |
| Raw Layer | `line_messages`, `slack_messages`, `teams_messages`, `outlook_messages` | チャネル別の原本データ |
| Attachment Layer | `slack_attachments`, `teams_attachments`, `outlook_attachments` | 添付ファイルのメタデータと保存先 |
| OCR Layer | `ocr_results` | minOCR の処理状態、結果、要約 |
| Context Layer | `unified_*`, `persons`, `identities`, `topics`, `message_classifications`, `topic_summaries` など | チャネル横断の文脈データ |
| Job Layer | `context_jobs` | Context Layer の非同期処理キュー |

原則として、チャネル別 raw データを source of truth とし、正規化・人物同定・分類・要約は再実行可能な派生データとして扱う。

## 6. AI エージェント連携

AI 連携はチャネルごとの即時応答と、Context Layer 用の意味処理に分かれる。

### 6.1 即時応答

Webhook 受信後、チャネルの利用目的に応じて AI エージェントを呼び出す。

例:

- LINE の通常チャット応答
- Slack thread agent / Codex 連携
- Teams Retrieval agent
- ドキュメント検索 agent

即時応答はユーザー体験のための同期処理であり、Context Layer の正規化・分類処理とは責務を分ける。

### 6.2 Context Layer 用 LLM 処理

Cross-Channel Context Layer では、分類、要約、決定事項抽出、TODO 抽出に LLM を使える。

LLM 関連処理は `CONTEXT_LLM_ENABLED=true` の場合に有効になる。無効な場合でも raw 保存、正規化、ルール分類までは動作する。

## 7. OCR 連携

Outlook / Slack / Teams の添付ファイルは、条件を満たす場合に minOCR へ投入できる。

処理フロー:

```text
添付ファイル保存
  |
  v
ocr_results に pending 行を作成
  |
  v
OCR worker が pending を取得
  |
  v
minOCR /api/v1/ocr/run に送信
  |
  v
result / document_type / summary を保存
```

OCR worker は `OCR_ENABLED=true` の場合に起動し、`OCR_POLL_INTERVAL_MS` 間隔で `processOcrQueue` を実行する。Context Layer の `unified_attachments` は、完了済み OCR 結果があれば `ocrResultId` と `extractedText` を取り込む。

## 8. Cross-Channel Context Layer

Cross-Channel Context Layer は、LINE / Slack / Teams / Outlook の raw データを共通データ型へ変換し、AI がプロジェクト別・トピック別の文脈として利用できるようにするレイヤーである。

詳細設計の起点は [issues/01-overview.md](../issues/01-overview.md)。

### 8.1 レイヤー構成

```text
[Raw Layer]
  outlook_messages / teams_messages / slack_messages / line_messages
        |
        v
[Normalized Message Layer]
  unified_conversations
  unified_messages
  unified_attachments
        |
        v
[Identity Layer]
  persons
  identities
  identity_merge_candidates
  project_members
        |
        v
[Classification Layer]
  projects
  topics
  project_routing_rules
  message_classifications
        |
        v
[Knowledge Layer]
  topic_summaries
  decisions
  action_items
        |
        v
[Context Retrieval Layer]
  AiProjectContext
```

### 8.2 処理フロー

```text
Webhook 受信
  |
  v
チャネル別 raw table に保存
  |
  v
normalize_message job を enqueue
  |
  v
UnifiedConversation / UnifiedMessage / UnifiedAttachment を upsert
  |
  v
resolve_identity job を enqueue
  |
  v
Identity / Person を解決
  |
  v
classify_message job を enqueue
  |
  v
Project / Topic を分類
  |
  v
update_topic_summary job を enqueue
  |
  v
TopicSummary / Decision / ActionItem を更新
  |
  v
/api/context から AI 用文脈を取得
```

`CONTEXT_LAYER_ENABLED=true` で raw 保存後の enqueue と worker が有効になる。

### 8.3 正規化

正規化は `src/lib/context/normalizers/` 配下にチャネル別 normalizer として実装される。

| チャネル | Normalizer | 主な変換 |
|---|---|---|
| Slack | `slack.ts` | channel / thread / message / actor |
| Teams | `teams.ts` | team channel / post thread / HTML text / actor |
| Outlook | `outlook.ts` | mail thread / subject / body / recipients |
| LINE | `line.ts` | user / group / room conversation |

各 normalizer は raw row を `NormalizedResult` に変換し、`normalize_message` job が `unified_*` テーブルへ冪等に upsert する。

### 8.4 人物同定

人物同定は `Person` と `Identity` を分離する。

- `Identity`: Slack user ID、Teams user ID、Outlook email、LINE user ID など、チャネル上の識別子
- `Person`: チャネル横断で同一人物として扱う内部概念

メールアドレスなど強い根拠がある場合は自動で紐付ける。displayName の一致のみでは自動マージせず、`identity_merge_candidates` に候補として保存する。

### 8.5 分類

分類は以下の順に行う。

1. `project_routing_rules` によるルール分類
2. `CONTEXT_LLM_ENABLED=true` の場合、LLM 分類
3. どちらでも確定できない場合は unknown として分類履歴を保存

分類結果は `message_classifications` に履歴として保存し、active な分類だけを Context Retrieval の対象にする。human 分類は自動分類より優先される。

### 8.6 要約・知識化

topic が確定した message は `update_topic_summary` job により `topic_summaries` を更新する。LLM が有効な場合、前回 summary と新規 message を使って差分更新する。

要約後、以下の抽出 job を enqueue する。

- `extract_decisions`
- `extract_action_items`

抽出結果は `decisions` と `action_items` に保存する。

## 9. Worker / Job 構成

### 9.1 OCR worker

`OCR_ENABLED=true` の場合、起動時に `processOcrQueue` が定期実行される。

主な設定:

| 環境変数 | 役割 |
|---|---|
| `OCR_ENABLED` | OCR worker 起動フラグ |
| `OCR_POLL_INTERVAL_MS` | OCR queue のポーリング間隔 |
| `OCR_MAX_RETRIES` | OCR 失敗時の最大リトライ回数 |
| `MINOCR_API_KEY` | minOCR API key |
| `MINOCR_PRESET_ID` | minOCR preset ID |

### 9.2 Context worker

`CONTEXT_LAYER_ENABLED=true` の場合、起動時に Context job handler を登録し、`processContextJobQueue` が定期実行される。

Job 一覧:

| Job | 入力 | 出力 |
|---|---|---|
| `normalize_message` | raw table + raw id | unified message |
| `resolve_identity` | unified message id | identity / person link |
| `classify_message` | unified message id | message classification |
| `update_topic_summary` | topic id + message id | topic summary revision |
| `extract_decisions` | message/topic context | decisions |
| `extract_action_items` | message/topic context | action items |

`context_jobs` は `(job_type, idempotency_key)` で重複 enqueue を防ぐ。

## 10. 管理 API

### 10.1 Outlook subscription 管理

`/api/admin/outlook/subscriptions` は Microsoft Graph subscription の登録、一覧、削除、更新、再作成を提供する。認証は `X-API-Key` と `CHATAPP_GATEWAY_APIKEY` の一致で行う。

### 10.2 Context Layer 管理

`/api/admin/context` は Context Layer の管理操作を提供する。

主な操作:

- identity merge candidate の一覧、承認、却下
- identity と person の unlink
- message の再分類
- topic の再要約
- failed job の requeue

## 11. Context Retrieval API

`GET /api/context` は AI エージェントへ渡すプロジェクト文脈を構築する。

入力候補:

- `projectId`
- `topicId`
- `conversationId`
- `messageId`
- `query`

出力は既定で JSON。`format=text` を指定すると AI prompt に渡しやすいテキスト形式で返す。

取得対象には以下が含まれる。

- project 情報
- relevant topics
- topic summary
- participants
- recent messages
- decisions
- action items

## 12. 設定・環境変数

主な環境変数:

| 分類 | 環境変数 |
|---|---|
| LINE | `LINE_CHANNEL_ID`, `LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN`, `LINE_ADMIN_IDS` |
| Slack | `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET` |
| Microsoft | `MicrosoftAppId`, `MicrosoftAppPassword`, `MicrosoftAppTenantId`, `TEAMS_OAUTH_CONNECTION_NAME`, `TEAMS_GRAPH_OBO_SCOPES` |
| Outlook | `OUTLOOK_NOTIFICATION_URL`, `CHATAPP_GATEWAY_APIKEY` |
| OCR | `OCR_ENABLED`, `OCR_POLL_INTERVAL_MS`, `OCR_MAX_RETRIES`, `MINOCR_API_KEY`, `MINOCR_PRESET_ID` |
| Context | `CONTEXT_LAYER_ENABLED`, `CONTEXT_POLL_INTERVAL_MS`, `CONTEXT_JOB_MAX_RETRIES`, `CONTEXT_LLM_ENABLED`, `CONTEXT_LLM_MODEL` |

秘密情報は `local.settings.json` またはデプロイ先の secret store で管理し、ログやスクリーンショットに含めない。

## 13. 非機能要件

### 13.1 冪等性

Webhook は再送される可能性があるため、raw 保存、job enqueue、正規化 upsert は重複に耐える必要がある。Context job は idempotency key で重複 enqueue を抑止する。

### 13.2 再処理性

raw データを source of truth とし、Context Layer の派生データは backfill や管理 API から再生成できる構成にする。

### 13.3 障害分離

OCR、Context Layer、LLM 処理の失敗が Webhook の raw 保存やチャネル応答全体を不要に止めないよう、非同期 job と retry で分離する。

### 13.4 個人情報保護

本文、メールアドレス、添付ファイル、チャネル ID、ユーザー ID を扱うため、ログには必要以上の本文・メールアドレス・認証情報を出さない。

### 13.5 LLM 非依存の最低限動作

LLM が無効でも、Webhook 受信、raw 保存、添付保存、正規化、ルール分類は動作する。要約、決定事項抽出、TODO 抽出は LLM 有効時の拡張機能として扱う。

## 14. 現在の制約

- Context Layer の worker は `CONTEXT_LAYER_ENABLED=true` のときのみ動作する。
- LLM 分類・要約・抽出は `CONTEXT_LLM_ENABLED=true` のときのみ動作する。
- Context Retrieval の query 検索は topic title の LIKE 検索であり、embedding 検索は将来拡張の位置付けである。
- displayName のみを根拠にした人物自動マージは行わない。
- Outlook subscription の延長はアプリ内常駐 timer ではなく、管理 API を外部スケジューラから叩く運用を想定する。

## 15. 今後の拡張方針

優先度の高い拡張候補:

- Context Retrieval の embedding 検索対応
- 人物マージ候補の UI
- topic / project の管理 UI
- Outlook subscription renewal の運用自動化
- LLM 分類・要約の評価データ整備
- 権限管理とテナント分離の強化
- Context Layer の observability 強化

## 16. 関連ファイル

| 領域 | 主なファイル |
|---|---|
| アプリ起動 | `src/index.ts` |
| DB schema | `src/lib/db/schema.ts` |
| LINE route | `src/routes/line.ts` |
| Slack route | `src/routes/slack.ts` |
| Teams route | `src/routes/teams.ts` |
| Outlook route | `src/routes/outlook.ts` |
| OCR worker | `src/lib/ocr/processQueue.ts` |
| Context jobs | `src/lib/context/jobs/` |
| Context normalizers | `src/lib/context/normalizers/` |
| Context classification | `src/lib/context/classify/` |
| Context identity | `src/lib/context/identity/` |
| Context summary | `src/lib/context/summarize/` |
| Context retrieval | `src/lib/context/retrieval/` |
| Context overview issue | `issues/01-overview.md` |
