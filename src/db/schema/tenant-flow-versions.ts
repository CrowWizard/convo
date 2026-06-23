import { index, integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import type { FlowDefinition } from "../../flow/flow-types.js";
import { tenants } from "./tenants.js";

export const tenantFlowVersions = pgTable("tenant_flow_versions", {
  tenantId: text("tenant_id").notNull().references(() => tenants.id),
  flowName: text("flow_name").notNull(),
  version: integer("version").notNull(),
  status: text("status").notNull().default("draft"),
  definition: jsonb("definition").$type<FlowDefinition>().notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.flowName, table.version] }),
  index("idx_tenant_flow_versions_published").on(table.tenantId, table.status, table.flowName, table.version)
]);
