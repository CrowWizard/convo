import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { productImportJobs } from "./product-import-jobs.js";
import { productImportSnapshotSessions } from "./product-import-snapshot-sessions.js";

export const productImportSnapshotUploads = pgTable("product_import_snapshot_uploads", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => productImportSnapshotSessions.id, { onDelete: "cascade" }),
  jobId: uuid("job_id").notNull().references(() => productImportJobs.id, { onDelete: "cascade" }),
  sourceUrl: text("source_url").notNull(),
  title: text("title").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  index("idx_product_import_snapshot_uploads_session_created").on(table.sessionId, table.createdAt),
  index("idx_product_import_snapshot_uploads_job").on(table.jobId)
]);
