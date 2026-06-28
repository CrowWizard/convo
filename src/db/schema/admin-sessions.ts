import { text, timestamp, uuid, pgTable } from "drizzle-orm/pg-core";
import { adminAccounts } from "./admin-accounts.js";

export const adminSessions = pgTable("admin_sessions", {
  id: text("id").primaryKey(),
  accountId: uuid("account_id").notNull().references(() => adminAccounts.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  userAgent: text("user_agent"),
  ipHash: text("ip_hash")
});
