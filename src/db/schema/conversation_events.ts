import { sql } from "drizzle-orm";
import { foreignKey, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { ConversationEventType } from "../../types/events.js";
import { conversations } from "./conversations.js";
import { users } from "./users.js";

export const conversationEvents = pgTable("conversation_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: text("tenant_id").notNull(),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id),
  userId: text("user_id").notNull(),
  sessionId: text("session_id").notNull(),
  type: text("type").$type<ConversationEventType>().notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  foreignKey({
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id]
  }),
  index("idx_conversation_events_dialogue_history")
    .on(table.tenantId, table.conversationId, table.createdAt.desc(), table.id.desc())
    .where(sql`(${table.type} = 'message_received' AND length(btrim(coalesce(${table.payload}->>'message', ''))) > 0)
      OR (${table.type} = 'reply_sent' AND length(btrim(coalesce(${table.payload}->>'reply', ''))) > 0)`)
]);
