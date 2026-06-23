import { foreignKey, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { conversations } from "./conversations.js";
import { users } from "./users.js";

export const flowResults = pgTable("flow_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: text("tenant_id").notNull(),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id),
  userId: text("user_id").notNull(),
  flowName: text("flow_name").notNull(),
  intent: text("intent").notNull(),
  slots: jsonb("slots").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").notNull().default("completed"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  foreignKey({
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id]
  })
]);
