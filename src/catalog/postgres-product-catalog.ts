import { and, eq, ilike, or, sql } from "drizzle-orm";
import type { AppDatabase } from "../db/drizzle.js";
import { products } from "../db/schema/index.js";
import type { ProductCatalog, ProductEntry, ProductSearchResult, ProductCatalogConfig } from "../catalog/product-catalog.js";

const SEARCH_LIMIT = 50;

export class PostgresProductCatalog implements ProductCatalog {
  public constructor(private readonly db: AppDatabase) {}

  public async search(tenantId: string, query: string, category?: string, config?: ProductCatalogConfig): Promise<ProductSearchResult> {
    const conditions = [eq(products.tenantId, tenantId), eq(products.status, "active")];

    if (category !== undefined) {
      conditions.push(eq(products.category, category));
    }

    const escapedQuery = escapeLikeWildcards(query);
    const searchPattern = `%${escapedQuery}%`;
    const searchableFields = config?.searchableFields ?? ["spec", "name", "category", "description"];

    const fieldConditions = buildFieldSearchConditions(searchableFields, searchPattern);
    const attrCondition = sql`exists(select 1 from jsonb_each_text(${products.attributes}) where value ilike ${searchPattern})`;

    const allSearchConditions = fieldConditions.length > 0
      ? or(...fieldConditions, attrCondition)
      : attrCondition;

    if (allSearchConditions !== undefined) {
      conditions.push(allSearchConditions);
    }

    const rows = await this.db
      .select()
      .from(products)
      .where(and(...conditions))
      .orderBy(products.sortOrder)
      .limit(SEARCH_LIMIT);

    const results = rows.map(mapRow);
    const matchType = results.length === 1 ? "single" : results.length > 1 ? "multiple" : "none";

    return { matchType, results };
  }

  public async getById(tenantId: string, productId: string): Promise<ProductEntry | undefined> {
    const rows = await this.db
      .select()
      .from(products)
      .where(and(
        eq(products.tenantId, tenantId),
        eq(products.id, productId),
        eq(products.status, "active")
      ))
      .limit(1);

    const row = rows[0];
    if (row === undefined) return undefined;

    return mapRow(row);
  }

  public async list(tenantId: string, category?: string): Promise<ProductEntry[]> {
    const conditions = [eq(products.tenantId, tenantId), eq(products.status, "active")];

    if (category !== undefined) {
      conditions.push(eq(products.category, category));
    }

    const rows = await this.db
      .select()
      .from(products)
      .where(and(...conditions))
      .orderBy(products.sortOrder)
      .limit(SEARCH_LIMIT);

    return rows.map(mapRow);
  }
}

function mapRow(row: typeof products.$inferSelect): ProductEntry {
  return {
    id: row.id,
    tenantId: row.tenantId,
    category: row.category,
    name: row.name,
    spec: row.spec,
    description: row.description,
    price: row.price,
    stock: row.stock,
    status: row.status,
    attributes: row.attributes,
  };
}

function escapeLikeWildcards(input: string): string {
  return input.replace(/%/g, "\\%").replace(/_/g, "\\_");
}

function buildFieldSearchConditions(fields: string[], pattern: string): ReturnType<typeof ilike>[] {
  const fieldMap: Record<string, typeof products.spec | typeof products.name | typeof products.category | typeof products.description> = {
    spec: products.spec,
    name: products.name,
    category: products.category,
    description: products.description,
  };

  const conditions: ReturnType<typeof ilike>[] = [];

  for (const field of fields) {
    const column = fieldMap[field];
    if (column !== undefined) {
      conditions.push(ilike(column, pattern));
    }
  }

  return conditions;
}
