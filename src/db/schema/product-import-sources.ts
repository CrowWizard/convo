import { integer, jsonb, pgTable, text, timestamp, uuid, index } from "drizzle-orm/pg-core";
import { tenants } from "./tenants.js";

export const productImportSources = pgTable("product_import_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: text("tenant_id").notNull().references(() => tenants.id),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  url: text("url"),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").notNull().default("active"),
  lastJobId: uuid("last_job_id"),
  syncIntervalMinutes: integer("sync_interval_minutes"),
  nextSyncAt: timestamp("next_sync_at", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  index("idx_product_import_sources_tenant_kind").on(table.tenantId, table.kind, table.status)
]);
