import { jsonb, pgTable, text, timestamp, uuid, index } from "drizzle-orm/pg-core";
import { adminAccounts } from "./admin-accounts.js";
import { productImportSources } from "./product-import-sources.js";
import { tenants } from "./tenants.js";

export const productImportJobs = pgTable("product_import_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: text("tenant_id").notNull().references(() => tenants.id),
  sourceId: uuid("source_id").references(() => productImportSources.id),
  kind: text("kind").notNull(),
  status: text("status").notNull().default("pending"),
  input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
  summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => adminAccounts.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  index("idx_product_import_jobs_tenant_created").on(table.tenantId, table.createdAt),
  index("idx_product_import_jobs_source").on(table.sourceId)
]);
