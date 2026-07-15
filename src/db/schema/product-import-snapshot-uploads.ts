import { sql } from "drizzle-orm";
import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { productImportJobs } from "./product-import-jobs.js";
import { productImportSnapshotSessions } from "./product-import-snapshot-sessions.js";
import { tenants } from "./tenants.js";

export const productImportSnapshotUploads = pgTable("product_import_snapshot_uploads", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => productImportSnapshotSessions.id, { onDelete: "cascade" }),
  jobId: uuid("job_id").notNull().references(() => productImportJobs.id, { onDelete: "cascade" }),
  tenantId: text("tenant_id").references(() => tenants.id),
  schemaVersion: text("schema_version"),
  snapshotId: text("snapshot_id"),
  sourcePlatform: text("source_platform"),
  sourceItemId: text("source_item_id"),
  capturedAt: timestamp("captured_at", { withTimezone: true }),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>(),
  normalized: jsonb("normalized").$type<Record<string, unknown>>(),
  diagnostics: jsonb("diagnostics").$type<Record<string, unknown>>().notNull().default({}),
  sourceUrl: text("source_url").notNull(),
  title: text("title").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  index("idx_product_import_snapshot_uploads_session_created").on(table.sessionId, table.createdAt),
  index("idx_product_import_snapshot_uploads_job").on(table.jobId),
  index("idx_product_import_snapshot_uploads_tenant_created").on(table.tenantId, table.createdAt),
  index("idx_product_import_snapshot_uploads_source_item").on(table.sourcePlatform, table.sourceItemId),
  uniqueIndex("uq_product_import_snapshot_uploads_tenant_snapshot")
    .on(table.tenantId, table.snapshotId)
    .where(sql`${table.snapshotId} IS NOT NULL`)
]);
