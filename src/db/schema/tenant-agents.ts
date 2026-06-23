import { boolean, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { tenants } from "./tenants.js";

export const tenantAgents = pgTable("tenant_agents", {
  tenantId: text("tenant_id").notNull().references(() => tenants.id),
  agentId: text("agent_id").notNull(),
  displayName: text("display_name").notNull(),
  personaPrompt: text("persona_prompt").notNull().default(""),
  isDefault: boolean("is_default").notNull().default(false),
  status: text("status").notNull().default("active"),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.agentId] })
]);
