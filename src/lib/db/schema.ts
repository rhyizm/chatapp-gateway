import { sqliteTable, text, primaryKey, integer } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

export const tenants = sqliteTable("tenants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
});

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  root: text("root").notNull(),
  description: text("description"),
});

export const tenantProjects = sqliteTable(
  "tenant_projects",
  {
    tenantId: text("tenant_id").notNull().references(() => tenants.id),
    projectId: text("project_id").notNull().references(() => projects.id),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.tenantId, table.projectId] }),
  }),
);

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name"),
  role: text("role", { enum: ["admin", "user"] }),
  tenantId: text("tenant_id").references(() => tenants.id),
  lineId: text("line_id").notNull().default(""),
  currentProjectId: text("current_project_id").references(() => projects.id),
  mode: text("mode"),
});

export const threads = sqliteTable("threads", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  history: text("history", { mode: "json" }).notNull(),
  previousResponseId: text("previous_response_id"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull(),
});

export const userChatRollups = sqliteTable(
  "user_chat_rollups",
  {
    userId: text("user_id").notNull().references(() => users.id),
    periodType: text("period_type", { enum: ["day", "month"] }).notNull(),
    periodStart: text("period_start").notNull(),
    chatCount: integer("chat_count").notNull().default(0),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.periodType, table.periodStart] }),
  }),
);
