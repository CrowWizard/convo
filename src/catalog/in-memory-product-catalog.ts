import type { ProductCatalog, ProductEntry, ProductSearchResult, ProductCatalogConfig } from "./product-catalog.js";

export class InMemoryProductCatalog implements ProductCatalog {
  private readonly products = new Map<string, ProductEntry>();

  public constructor(initialProducts: ProductEntry[] = []) {
    for (const product of initialProducts) {
      this.products.set(this.key(product.tenantId, product.id), product);
    }
  }

  public async search(tenantId: string, query: string, category?: string, config?: ProductCatalogConfig): Promise<ProductSearchResult> {
    const candidates = this.filterByTenantAndCategory(tenantId, category);
    const results = this.fuzzyMatch(candidates, query, config?.searchableFields);
    const matchType = results.length === 1 ? "single" : results.length > 1 ? "multiple" : "none" as const;

    return { matchType, results };
  }

  public async getById(tenantId: string, productId: string): Promise<ProductEntry | undefined> {
    return this.products.get(this.key(tenantId, productId));
  }

  public async list(tenantId: string, category?: string): Promise<ProductEntry[]> {
    return this.filterByTenantAndCategory(tenantId, category);
  }

  private filterByTenantAndCategory(tenantId: string, category?: string): ProductEntry[] {
    return Array.from(this.products.values()).filter((p) => {
      if (p.tenantId !== tenantId || p.status !== "active") return false;
      if (category !== undefined && p.category !== category) return false;
      return true;
    });
  }

  private key(tenantId: string, productId: string): string {
    return `${tenantId}:${productId}`;
  }

  private fuzzyMatch(products: ProductEntry[], query: string, searchableFields?: string[]): ProductEntry[] {
    const terms = query.split(/[\s,，、]+/).filter((t) => t.length > 0);
    if (terms.length === 0) return [];

    const normalizedTerms = terms.map((t) => t.toLowerCase().replace(/[\s.-]/g, ""));

    const defaultFields = ["spec", "name", "category", "description"];
    const fields = searchableFields ?? defaultFields;

    return products
      .map((product) => ({
        product,
        score: this.computeScore(product, normalizedTerms, fields),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.product);
  }

  private computeScore(product: ProductEntry, normalizedTerms: string[], fields: string[]): number {
    let totalScore = 0;

    for (const term of normalizedTerms) {
      let termScore = 0;

      for (const field of fields) {
        const value = this.getFieldValue(product, field);
        if (value === undefined) continue;

        const normalizedValue = String(value).toLowerCase().replace(/[\s.-]/g, "");
        if (normalizedValue.length === 0) continue;

        if (normalizedValue === term) {
          termScore = Math.max(termScore, 10);
        } else if (normalizedValue.includes(term) || term.includes(normalizedValue)) {
          termScore = Math.max(termScore, 5);
        }
      }

      for (const value of Object.values(product.attributes)) {
        if (typeof value !== "string") continue;
        const normalizedAttr = value.toLowerCase().replace(/[\s.-]/g, "");
        if (normalizedAttr.includes(term) || term.includes(normalizedAttr)) {
          termScore = Math.max(termScore, 3);
        }
      }

      totalScore += termScore;
    }

    return totalScore;
  }

  private getFieldValue(product: ProductEntry, field: string): string | undefined {
    const allowedFields: ReadonlySet<string> = new Set(["spec", "name", "category", "description", "price", "stock"]);
    if (!allowedFields.has(field)) return undefined;

    const record = product as unknown as Record<string, unknown>;
    const value = record[field];
    if (typeof value === "string") return value;
    return undefined;
  }
}
