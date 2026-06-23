export type ProductEntry = {
  id: string;
  tenantId: string;
  category: string;
  name: string;
  spec: string;
  description: string;
  price: string;
  stock: string;
  status: string;
  attributes: Record<string, unknown>;
};

export type ProductSearchResult = {
  matchType: "single" | "multiple" | "none";
  results: ProductEntry[];
};

export type ProductCatalogConfig = {
  searchableFields?: string[];
};

export interface ProductCatalog {
  search(tenantId: string, query: string, category?: string, config?: ProductCatalogConfig): Promise<ProductSearchResult>;
  getById(tenantId: string, productId: string): Promise<ProductEntry | undefined>;
  list(tenantId: string, category?: string): Promise<ProductEntry[]>;
}
