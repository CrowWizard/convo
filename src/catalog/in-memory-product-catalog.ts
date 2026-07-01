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

      for (const value of this.getSafeAttributeValues(product.attributes)) {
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

  private getSafeAttributeValues(attributes: Record<string, unknown>): string[] {
    const values: string[] = [];
    const facts = Array.isArray(attributes.facts) ? attributes.facts : [];
    for (const item of facts) {
      const fact = this.toRecord(item);
      if (fact.answerable !== true || fact.status !== "approved") continue;
      if (this.isUnsafeFact(fact)) continue;
      if (typeof fact.key === "string") values.push(fact.key);
      if (typeof fact.value === "string") values.push(fact.value);
    }

    const skuDetails = Array.isArray(attributes.skuDetails) ? attributes.skuDetails : [];
    for (const item of skuDetails) {
      const sku = this.toRecord(item);
      if (!this.isAvailableSku(sku)) continue;
      if (typeof sku.skuId === "string") values.push(sku.skuId);
      if (!Array.isArray(sku.options)) continue;
      for (const option of sku.options) {
        const optionRecord = this.toRecord(option);
        if (typeof optionRecord.value === "string") values.push(optionRecord.value);
      }
    }

    return values;
  }

  private toRecord(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
  }

  private isUnsafeFact(fact: Record<string, unknown>): boolean {
    const key = String(fact.key ?? "");
    const value = String(fact.value ?? "");
    const text = `${key} ${value}`;
    if (value.length < 2) return true;
    if (/^(参数信息|图文详情|用户评价|商品详情|展开全部|查看全部|请选择)$/.test(value)) return true;
    return /详见包装|见包装|以包装为准|咨询客服|以实物为准|随机|约|可能|预计/.test(value)
      && /配料|食品添加剂|生产日期|保质期|认证|适用人群|过敏原|执行标准|许可证/.test(text);
  }

  private isAvailableSku(sku: Record<string, unknown>): boolean {
    if (sku.available !== true) return false;
    if (sku.quantity === 0) return false;
    return !/无货|缺货|已售罄|暂时售罄|卖光|下架/.test(String(sku.quantityText ?? ""));
  }
}
