# Slackメッセージイベントのドキュメント

```json
{
  "token": "I7ssaZtzoDyJVA1H0dRWvX3k",
  "team_id": "T0AH63L3E0N",
  "context_team_id": "T0AH63L3E0N",
  "context_enterprise_id": null,
  "api_app_id": "A0AMW62G2R3",
  "event": {
    "type": "message",
    "text": "Reply and attached a file",
    "files": [
      {
        "id": "F0ANCH5DZMX",
        "created": 1774060983,
        "timestamp": 1774060983,
        "name": "114.pdf",
        "title": "114.pdf",
        "mimetype": "application/pdf",
        "filetype": "pdf",
        "pretty_type": "PDF",
        "user": "U0AH1PAUJN7",
        "user_team": "T0AH63L3E0N",
        "editable": false,
        "size": 38544,
        "mode": "hosted",
        "is_external": false,
        "external_type": "",
        "is_public": true,
        "public_url_shared": false,
        "display_as_bot": false,
        "username": "",
        "url_private": "https://files.slack.com/files-pri/T0AH63L3E0N-F0ANCH5DZMX/114.pdf",
        "url_private_download": "https://files.slack.com/files-pri/T0AH63L3E0N-F0ANCH5DZMX/download/114.pdf",
        "media_display_type": "unknown",
        "thumb_pdf": "https://files.slack.com/files-tmb/T0AH63L3E0N-F0ANCH5DZMX-e5e009b171/114_thumb_pdf.png",
        "thumb_pdf_w": 909,
        "thumb_pdf_h": 1286,
        "permalink": "https://misclibllc.slack.com/files/U0AH1PAUJN7/F0ANCH5DZMX/114.pdf",
        "permalink_public": "https://slack-files.com/T0AH63L3E0N-F0ANCH5DZMX-773fee753d",
        "skipped_shares": true,
        "has_rich_preview": false,
        "file_access": "visible"
      }
    ],
    "upload": false,
    "user": "U0AH1PAUJN7",
    "display_as_bot": false,
    "blocks": [
      {
        "type": "rich_text",
        "block_id": "s+G9U",
        "elements": [
          {
            "type": "rich_text_section",
            "elements": [
              {
                "type": "text",
                "text": "Reply and attached a file"
              }
            ]
          }
        ]
      }
    ],
    "ts": "1774061002.691649",
    "client_msg_id": "d12267a0-6698-485c-9ebd-61aa58734d9b",
    "thread_ts": "1774059758.140679",
    "parent_user_id": "U0AH1PAUJN7",
    "channel": "C0AH63NH72A",
    "subtype": "file_share",
    "event_ts": "1774061002.691649",
    "channel_type": "channel"
  },
  "type": "event_callback",
  "event_id": "Ev0ANCH91R5F",
  "event_time": 1774061002,
  "authorizations": [
    {
      "enterprise_id": null,
      "team_id": "T0AH63L3E0N",
      "user_id": "U0ANCFL0H1P",
      "is_bot": true,
      "is_enterprise_install": false
    }
  ],
  "is_ext_shared_channel": false,
  "event_context": "4-eyJldCI6Im1lc3NhZ2UiLCJ0aWQiOiJUMEFINjNMM0UwTiIsImFpZCI6IkEwQU1XNjJHMlIzIiwiY2lkIjoiQzBBSDYzTkg3MkEifQ"
}
```

これまでの3つのメッセージをまとめて解説します。

---

### 外側のペイロード（共通）

| フィールド | 説明 |
|---|---|
| `token` | 旧来の検証トークン（現在は署名検証が推奨） |
| `team_id` | イベントが発生したワークスペースのID |
| `context_team_id` | イベントのコンテキストとなるワークスペースID（通常 `team_id` と同じ） |
| `context_enterprise_id` | Enterprise GridのOrganization ID（非Enterpriseは `null`） |
| `api_app_id` | このイベントを受信したSlackアプリのID |
| `type` | ペイロードの種別。イベント通知は常に `event_callback` |
| `event_id` | イベントの一意なID。冪等性の担保（重複処理防止）に使用 |
| `event_time` | イベント発生時刻（Unixタイムスタンプ） |
| `is_ext_shared_channel` | 外部ワークスペースと共有されたチャンネルかどうか |
| `event_context` | イベントのコンテキストを示すエンコード済み文字列 |

---

### event オブジェクト

| フィールド | 説明 | 備考 |
|---|---|---|
| `type` | イベントの種別 | 常に `message` |
| `subtype` | メッセージの種別 | 通常メッセージは存在しない。ファイル添付時は `file_share` |
| `user` | メッセージを送信したユーザーのID | |
| `text` | メッセージ本文 | |
| `ts` | メッセージのタイムスタンプ | チャンネル内で一意なIDとしても使われる |
| `event_ts` | イベント発生のタイムスタンプ | 通常 `ts` と同じ |
| `client_msg_id` | Slackクライアントが付与したメッセージの一意なID | |
| `thread_ts` | 返信先の親メッセージの `ts` | スレッド返信時のみ存在。この値の有無でスレッド返信か判別できる |
| `parent_user_id` | 親メッセージを投稿したユーザーのID | スレッド返信時のみ存在 |
| `channel` | メッセージが投稿されたチャンネルのID | |
| `channel_type` | チャンネルの種別 | `channel`=パブリック、`group`=プライベート、`im`=DM |
| `team` | メッセージが投稿されたワークスペースのID | |
| `blocks` | Block Kit形式のメッセージ構造 | リッチテキストの構造化データ |
| `files` | 添付ファイルの配列 | ファイル添付時のみ存在 |
| `upload` | 新規アップロードかどうか | ファイル添付時のみ存在 |
| `display_as_bot` | ボットとして表示するかどうか | ファイル添付時のみ存在 |

---

### event.files（ファイル添付時のみ）

| フィールド | 説明 |
|---|---|
| `id` | ファイルの一意なID |
| `name` / `title` | ファイル名 |
| `mimetype` | MIMEタイプ（例: `application/pdf`） |
| `filetype` / `pretty_type` | ファイル種別（例: `pdf` / `PDF`） |
| `size` | ファイルサイズ（バイト） |
| `created` / `timestamp` | ファイルのアップロード日時（Unixタイムスタンプ） |
| `url_private` | ファイルのURL（Bot Tokenによる認証が必要） |
| `url_private_download` | 直接ダウンロード用URL（同上） |
| `permalink` | Slack上のファイルへの固定リンク |
| `permalink_public` | 公開用の固定リンク |
| `thumb_pdf` | PDFのサムネイル画像URL |
| `thumb_pdf_w` / `thumb_pdf_h` | サムネイルの幅・高さ（px） |
| `is_public` | ファイルが公開されているかどうか |
| `is_external` | 外部ストレージのファイルかどうか |
| `mode` | ファイルのホスティング方式（`hosted` = Slackがホスト） |
| `file_access` | ファイルへのアクセス状態（`visible` = 参照可能） |
| `has_rich_preview` | リッチプレビューが存在するかどうか |
| `media_display_type` | メディアの表示タイプ |
| `user` | アップロードしたユーザーのID |
| `user_team` | アップロードしたユーザーのワークスペースID |
| `editable` | ファイルが編集可能かどうか |
| `skipped_shares` | 共有がスキップされたかどうか |

---

### authorizations

| フィールド | 説明 |
|---|---|
| `enterprise_id` | Enterprise ID（非Enterpriseは `null`） |
| `team_id` | インストール先ワークスペースのID |
| `user_id` | ボット自身のユーザーID（`event.user` の送信者IDとは別物） |
| `is_bot` | ボットによるインストールかどうか |
| `is_enterprise_install` | Enterprise Grid全体へのインストールかどうか |