import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { adminAccounts } from "./admin-accounts.js";
import { tenants } from "./tenants.js";

export const productManualTemplates = pgTable("product_manual_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  scope: text("scope").notNull(),
  tenantId: text("tenant_id").references(() => tenants.id),
  ownerAccountId: uuid("owner_account_id").references(() => adminAccounts.id),
  name: text("name").notNull(),
  itemType: text("item_type").notNull().default("service"),
  content: text("content").notNull().default(""),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
});
