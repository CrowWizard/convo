import { index, integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export const products = pgTable("products", {
  id: text("id").notNull(),
  tenantId: text("tenant_id").notNull(),
  category: text("category").notNull(),
  name: text("name").notNull(),
  spec: text("spec").notNull(),
  description: text("description").notNull().default(""),
  price: text("price").notNull().default(""),
  stock: text("stock").notNull().default(""),
  status: text("status").notNull().default("active"),
  sortOrder: integer("sort_order").notNull().default(0),
  attributes: jsonb("attributes").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.id] }),
  index("idx_products_tenant_status_category").on(table.tenantId, table.status, table.category, table.sortOrder),
]);
