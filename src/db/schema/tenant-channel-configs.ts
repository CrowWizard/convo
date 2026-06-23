import { index, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { tenants } from "./tenants.js";

export const tenantChannelConfigs = pgTable("tenant_channel_configs", {
  tenantId: text("tenant_id").notNull().references(() => tenants.id),
  channel: text("channel").notNull(),
  externalTenantId: text("external_tenant_id"),
  inboxId: text("inbox_id"),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.channel] }),
  index("idx_tenant_channel_configs_inbox").on(table.channel, table.inboxId, table.status),
  index("idx_tenant_channel_configs_external").on(table.channel, table.externalTenantId, table.status)
]);
