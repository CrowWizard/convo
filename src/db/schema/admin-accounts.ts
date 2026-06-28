import { text, timestamp, uuid, pgTable } from "drizzle-orm/pg-core";
import { tenants } from "./tenants.js";

export const adminAccounts = pgTable("admin_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull(),
  tenantId: text("tenant_id").references(() => tenants.id),
  status: text("status").notNull().default("active"),
  displayName: text("display_name").notNull().default(""),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
});
