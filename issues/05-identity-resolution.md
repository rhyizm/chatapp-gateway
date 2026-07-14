# 05. Identity Resolution 仕様書

## 1. 目的

Outlook / Teams / Slack / LINE の各チャネルで観測される外部アカウントを、アプリ内の同一人物 `Person` に結びつけるための仕様を定義する。

この機能により、AI はチャネルをまたいで「誰が何を言ったか」「誰が担当者か」「誰が意思決定者か」を理解できる。

## 2. 基本モデル

```text
Person
  └─ Identity
       └─ Channel Actor
```

- `Identity`: チャネル上の外部アカウント
- `Person`: アプリ内で統合された同一人物

例:

```text
Person: 田中 太郎
  ├─ Outlook: tanaka@example.com
  ├─ Teams: aad-user-id-xxx / tanaka@example.com
  ├─ Slack: U123456 / tanaka
  └─ LINE: Uxxxxxxxx / 田中
```

## 3. 解決パイプライン

```text
UnifiedMessage 作成
  ↓
ActorCandidate 抽出
  ↓
Identity upsert
  ↓
Person 自動解決
  ↓
必要なら identity_merge_candidates 作成
  ↓
UnifiedMessage.authorIdentityId / authorPersonId 更新
```

## 4. ActorCandidate

Normalizer は、author から以下の候補情報を生成する。

```ts
type ActorCandidate = {
  channelType: "outlook" | "teams" | "slack" | "line";
  externalUserId?: string | null;
  externalWorkspaceId?: string | null;
  externalTenantId?: string | null;
  email?: string | null;
  displayName?: string | null;
  username?: string | null;
};
```

## 5. Identity upsert ルール

### 5.1 主キー候補

原則として以下で既存 Identity を検索する。

```text
channelType + externalWorkspaceId + externalTenantId + externalUserId
```

externalUserId がない場合は、以下を fallback とする。

```text
channelType + email
```

### 5.2 更新ルール

既存 Identity が見つかった場合:

- email が null で新規候補に email がある場合は更新
- displayName は最新値で更新してよい
- username は最新値で更新してよい
- personId は自動で上書きしない
- verified = true の Identity は personId を自動変更しない

## 6. 自動マージ条件

以下は自動で同一 Person に統合してよい。

| 条件 | confidence | verified | source |
|---|---:|---|---|
| 同一 Azure AD user id | 1.00 | true | rule |
| Outlook email = Teams UPN/email | 1.00 | true | rule |
| Outlook email = Slack profile email | 0.98 | true | rule |
| Teams email = Slack profile email | 0.98 | true | rule |
| 手動承認済み | 1.00 | true | human |
| 管理者定義マッピング | 1.00 | true | human |

## 7. 候補化のみの条件

以下は自動マージせず、`identity_merge_candidates` に保存する。

| 条件 | score 目安 | 理由 |
|---|---:|---|
| displayName 完全一致 | 0.70〜0.90 | 同姓同名リスクあり |
| username 一致 | 0.60〜0.85 | 短い username は危険 |
| LINE displayName = Slack displayName | 0.40〜0.70 | LINE 表示名は弱い |
| 同じ Project / Topic に頻出 | 0.50〜0.80 | 状況証拠に留まる |
| LLM が同一人物と判断 | 0.60〜0.90 | LLM 判断のみでは確定不可 |

## 8. 自動マージ禁止条件

以下は自動マージしてはならない。

- displayName 一致のみ
- LINE displayName 一致のみ
- LLM 判断のみ
- 同じチャンネルにいるだけ
- 同じプロジェクトで発言しているだけ
- email domain が同じだけ

## 9. Confidence 基準

| confidence / score | 扱い |
|---:|---|
| 0.98〜1.00 | 強い根拠がある場合のみ自動マージ可 |
| 0.85〜0.98 | review 候補 |
| 0.60〜0.85 | 参考候補 |
| 0.60 未満 | 原則採用しない |

ただし 0.98 以上であっても、根拠が displayName や LLM のみであれば自動マージしない。

## 10. Person 作成ルール

Identity が既存 Person に結びつかない場合、新規 Person を作成できる。

### 10.1 作成タイミング

- Outlook / Teams / Slack で email が取得できる場合
- externalUserId が安定している場合
- message author として初回観測された場合

### 10.2 Person 初期値

```ts
type CreatePersonInput = {
  displayName: string;
  canonicalEmail?: string | null;
  aliases: string[];
};
```

優先順位:

1. email の local part ではなく displayName を優先
2. displayName がなければ email
3. email がなければ username
4. それもなければ externalUserId

## 11. Person への紐付けルール

### 11.1 既存 Person がある場合

同一 email を持つ verified Identity がある場合、その Person に紐づける。

### 11.2 既存 Person がない場合

新規 Person を作成し、Identity を紐づける。

### 11.3 複数候補がある場合

自動紐付けせず candidate として保存する。

## 12. identity_merge_candidates

候補は以下の型で保存する。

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
};
```

### 12.1 evidenceJson 例

```json
{
  "matchedFields": ["displayName"],
  "sharedProjects": ["project_123"],
  "sharedConversations": ["conv_456"],
  "llmReason": "Both identities use the same rare display name and appear in the same project context."
}
```

## 13. LLM の利用方針

LLM は候補生成と理由付けにのみ使う。LLM の判断だけで `personId` を確定してはならない。

### 13.1 入力

```ts
type IdentityMatchInput = {
  identityA: {
    channelType: string;
    displayName?: string;
    emailDomain?: string;
    username?: string;
  };
  identityB: {
    channelType: string;
    displayName?: string;
    emailDomain?: string;
    username?: string;
  };
  sharedContexts: {
    sameProjectIds: string[];
    sameConversationIds: string[];
    similarMentionPatterns: string[];
  };
};
```

### 13.2 出力

```ts
type IdentityMatchResult = {
  isSamePerson: boolean;
  confidence: number;
  reason: string;
  shouldRequireHumanReview: boolean;
};
```

## 14. LINE の扱い

LINE は email や社内 ID が取れないケースが多いため、慎重に扱う。

### 14.1 ルール

- LINE userId は Identity として保存する
- displayName は alias 候補として保存する
- displayName 一致だけで Person 自動マージしない
- LINE の人物紐付けは原則 candidate または human 承認

### 14.2 例

```json
{
  "channelType": "line",
  "externalUserId": "Uxxxxxxxx",
  "displayName": "田中",
  "confidence": 0.45,
  "verified": false,
  "source": "system"
}
```

## 15. Slack の扱い

Slack profile email が取得できる場合は強い識別子として扱う。取得できない場合は Slack user id と displayName / username のみで Identity を作成する。

### 15.1 email 取得可能

- Outlook / Teams email と一致すれば自動マージ可

### 15.2 email 取得不可

- displayName / username 一致は候補化のみ
- 手動承認または管理者マッピングを推奨

## 16. Teams / Outlook の扱い

Microsoft 365 環境では、Teams と Outlook は UPN / email / AAD user id で高信頼に結びつけられる可能性が高い。

### 16.1 自動マージ可

- Outlook sender email = Teams userPrincipalName
- Outlook sender email = Teams email
- Teams AAD user id が同一

## 17. UnifiedMessage 更新

Identity 解決後、`unified_messages` を更新する。

```ts
type UpdateMessageAuthorResolution = {
  messageId: string;
  authorIdentityId: string;
  authorPersonId?: string | null;
};
```

Person が未解決でも `authorIdentityId` は保存する。

## 18. 誤マージ解除

誤って Identity を Person に紐づけた場合に備え、以下の操作を用意する。

- Identity の `personId` を null に戻す
- 別 Person へ再紐付けする
- 既存 `message.authorPersonId` を再計算する
- 関連 `message_classifications` を必要に応じて再分類する
- audit log を残す

## 19. API 案

MVP では必須ではないが、人間承認を行う場合は以下を用意する。

```text
GET  /api/admin/identity/candidates
POST /api/admin/identity/candidates/:id/approve
POST /api/admin/identity/candidates/:id/reject
POST /api/admin/identity/merge
POST /api/admin/identity/unlink
```

## 20. テスト観点

- Outlook email と Teams email が一致したら同じ Person になる
- Slack email と Outlook email が一致したら同じ Person になる
- displayName 一致のみでは自動マージされない
- LINE displayName 一致のみでは自動マージされない
- verified Identity の personId が自動で上書きされない
- 誤マージ解除後に message authorPersonId を再計算できる
