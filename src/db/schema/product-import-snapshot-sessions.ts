import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { adminAccounts } from "./admin-accounts.js";
import { productImportJobs } from "./product-import-jobs.js";
import { tenants } from "./tenants.js";

export const productImportSnapshotSessions = pgTable("product_import_snapshot_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: text("tenant_id").notNull().references(() => tenants.id),
  kind: text("kind").notNull().default("taobao"),
  status: text("status").notNull().default("pending"),
  tokenHash: text("token_hash").notNull(),
  jobId: uuid("job_id").references(() => productImportJobs.id, { onDelete: "set null" }),
  lastError: text("last_error"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdBy: uuid("created_by").references(() => adminAccounts.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  index("idx_product_import_snapshot_tenant_created").on(table.tenantId, table.createdAt),
  index("idx_product_import_snapshot_token").on(table.tokenHash),
  index("idx_product_import_snapshot_job").on(table.jobId)
]);
