import { jsonb, pgTable, text, timestamp, uuid, index } from "drizzle-orm/pg-core";
import { productImportJobs } from "./product-import-jobs.js";
import { productImportSnapshotUploads } from "./product-import-snapshot-uploads.js";
import { tenants } from "./tenants.js";

export const productImportPreviewItems = pgTable("product_import_preview_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobId: uuid("job_id").notNull().references(() => productImportJobs.id, { onDelete: "cascade" }),
  tenantId: text("tenant_id").notNull().references(() => tenants.id),
  productId: text("product_id").notNull(),
  action: text("action").notNull(),
  confidence: text("confidence").notNull(),
  product: jsonb("product").$type<Record<string, unknown>>().notNull(),
  existingProduct: jsonb("existing_product").$type<Record<string, unknown> | null>(),
  diff: jsonb("diff").$type<Record<string, unknown>>().notNull().default({}),
  warnings: jsonb("warnings").$type<unknown[]>().notNull().default([]),
  sourceUrl: text("source_url"),
  snapshotUploadId: uuid("snapshot_upload_id")
    .references(() => productImportSnapshotUploads.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  index("idx_product_import_preview_job_action").on(table.jobId, table.action),
  index("idx_product_import_preview_tenant_product").on(table.tenantId, table.productId),
  index("idx_product_import_preview_snapshot_upload").on(table.snapshotUploadId)
]);
