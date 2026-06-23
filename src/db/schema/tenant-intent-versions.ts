import { index, integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import type { IntentDefinition } from "../../intent/intento-types.js";
import { tenants } from "./tenants.js";

export const tenantIntentVersions = pgTable("tenant_intent_versions", {
  tenantId: text("tenant_id").notNull().references(() => tenants.id),
  version: integer("version").notNull(),
  status: text("status").notNull().default("draft"),
  projectDescription: text("project_description").notNull().default(""),
  intents: jsonb("intents").$type<IntentDefinition[]>().notNull().default([]),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.version] }),
  index("idx_tenant_intent_versions_published").on(table.tenantId, table.status, table.version)
]);
