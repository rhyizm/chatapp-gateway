import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import type getDb from "../../db/client";

type Db = Awaited<ReturnType<typeof getDb>>;

/**
 * テスト用: Context Layer の migration のみを空 DB に適用する。
 *
 * 既存 migration 履歴 (0001_add_users_assets.sql 等) は fresh DB への適用が
 * 通らないため（duplicate column）、full history の migrate() は使わない。
 * FK 参照先の projects だけ最小構成で作成する。
 */
export async function applyContextLayerSchema(db: Db, migrationsDir = "drizzle"): Promise<void> {
  // 冪等: 既に適用済みならスキップ（同一 DB で複数 suite が beforeAll を呼ぶケース）
  const existing = await db.all<{ name: string }>(
    sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'context_jobs'`,
  );
  if (existing.length > 0) return;

  await db.run(sql`
    CREATE TABLE IF NOT EXISTS projects (
      id text PRIMARY KEY,
      name text NOT NULL,
      root text NOT NULL,
      description text,
      aliases_json text DEFAULT '[]' NOT NULL,
      status text DEFAULT 'active' NOT NULL
    )
  `);

  await createRawTables(db);

  const contextMigrations = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql") && f >= "0012")
    .sort();

  for (const file of contextMigrations) {
    const content = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    for (const statement of content.split("--> statement-breakpoint")) {
      const trimmed = statement.trim();
      if (!trimmed) continue;
      // projects / users への ALTER は上の CREATE TABLE に反映済み
      if (/ALTER TABLE `(projects|users)`/.test(trimmed)) continue;
      await db.run(sql.raw(trimmed));
    }
  }
}

/** raw layer のテーブルを schema.ts と同じ列構成で作成する（正規化テスト用）。 */
async function createRawTables(db: Db): Promise<void> {
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS users (
      id text PRIMARY KEY,
      role text,
      tenant_id text,
      line_id text DEFAULT '' NOT NULL,
      current_project_id text,
      mode text
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS slack_messages (
      id text PRIMARY KEY,
      team_id text NOT NULL,
      channel_id text NOT NULL,
      channel_type text NOT NULL,
      user_id text NOT NULL,
      text text DEFAULT '' NOT NULL,
      ts text NOT NULL,
      event_ts text NOT NULL,
      client_msg_id text,
      subtype text,
      thread_ts text,
      parent_user_id text,
      blocks text,
      has_files integer DEFAULT false NOT NULL,
      created_at text DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS slack_attachments (
      id text PRIMARY KEY,
      message_id text NOT NULL,
      name text NOT NULL,
      content_type text NOT NULL,
      size integer NOT NULL,
      url_private text NOT NULL,
      permalink text,
      file_path text,
      created_at text DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS teams_messages (
      id text PRIMARY KEY,
      tenant_id text,
      team_id text,
      channel_id text,
      conversation_id text NOT NULL,
      message_id text NOT NULL,
      root_message_id text NOT NULL,
      reply_to_id text,
      from_user_id text,
      from_name text,
      recipient_id text,
      recipient_name text,
      text text DEFAULT '' NOT NULL,
      text_format text,
      locale text,
      service_url text,
      channel_data text,
      entities text,
      has_attachments integer DEFAULT false NOT NULL,
      created_date_time text,
      created_at text DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS teams_attachments (
      id text PRIMARY KEY,
      message_id text NOT NULL,
      name text NOT NULL,
      content_type text NOT NULL,
      content_url text,
      thumbnail_url text,
      file_path text,
      created_at text DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS outlook_messages (
      id text PRIMARY KEY,
      subject text NOT NULL,
      received_date_time text NOT NULL,
      conversation_id text NOT NULL,
      from_address text NOT NULL,
      from_name text NOT NULL,
      to_recipients text NOT NULL,
      cc_recipients text NOT NULL,
      bcc_recipients text NOT NULL,
      reply_to text NOT NULL,
      body_content_type text NOT NULL,
      body_content text NOT NULL,
      has_attachments integer NOT NULL,
      importance text NOT NULL,
      is_read integer NOT NULL,
      internet_message_id text NOT NULL,
      created_at text DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS outlook_attachments (
      id text PRIMARY KEY,
      message_id text NOT NULL,
      name text NOT NULL,
      content_type text NOT NULL,
      size integer NOT NULL,
      is_inline integer NOT NULL,
      file_path text,
      created_at text DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS line_messages (
      id text PRIMARY KEY,
      user_id text,
      line_user_id text,
      reply_token text,
      message_type text NOT NULL,
      text text DEFAULT '' NOT NULL,
      source_type text,
      source_id text,
      timestamp integer,
      raw_event text,
      created_at text DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS ocr_results (
      id text PRIMARY KEY,
      source_type text NOT NULL,
      attachment_id text NOT NULL,
      file_path text,
      preset_id text NOT NULL,
      status text DEFAULT 'pending' NOT NULL,
      job_id text,
      result text,
      document_type text,
      summary text,
      error_message text,
      retry_count integer DEFAULT 0 NOT NULL,
      requested_at text,
      completed_at text,
      created_at text DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `);
}
