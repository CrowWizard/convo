import { z } from "zod";
import type {
  DiscoveredProductSource,
  ProductImportContext,
  ProductImportDiscoveryResult,
  ProductImportPreviewItemInput,
  ProductImportSourceInput,
  ProductImportValidationResult,
  ProductSourceAdapter
} from "./product-source-adapter.js";

const configSchema = z.object({
  baseUrl: z.string().url(),
  storeId: z.string().min(1).max(200),
  token: z.string().min(1).max(4_000),
  pageSize: z.number().int().positive().max(100).default(100),
  updatedAfter: z.string().datetime().optional()
}).strict();

type StoreProduct = Record<string, unknown>;

export class StoreApiProductSourceAdapter implements ProductSourceAdapter {
  public readonly kind = "store_api" as const;

  public isEnabled(): boolean {
    return true;
  }

  public async validateInput(input: ProductImportSourceInput): Promise<ProductImportValidationResult> {
    const parsed = configSchema.safeParse(input.config);
    return parsed.success
      ? { ok: true, errors: [], normalized: { ...input, config: parsed.data } }
      : { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) };
  }

  public async discover(input: ProductImportSourceInput): Promise<ProductImportDiscoveryResult> {
    const config = configSchema.parse(input.config);
    const items: DiscoveredProductSource[] = [];
    let page = 1;
    let hasMore = true;

    while (hasMore) {
      const url = new URL(`/openapi/v1/stores/${encodeURIComponent(config.storeId)}/products`, config.baseUrl);
      url.searchParams.set("page", String(page));
      url.searchParams.set("pageSize", String(config.pageSize));
      url.searchParams.set("sort", "updatedAt");
      url.searchParams.set("order", "desc");
      if (config.updatedAfter !== undefined) url.searchParams.set("updatedAfter", config.updatedAfter);
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${config.token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(30_000)
      });
      if (!response.ok) throw new Error(`商品 API 请求失败: HTTP ${response.status}`);
      const body = await response.json() as Record<string, unknown>;
      const pageItems = readItems(body);
      items.push(...pageItems.map((item, index) => ({
        url: `${url}#${index}`,
        itemId: readString(item, ["id", "productId", "sku", "code"]) ?? `${page}-${index}`,
        raw: item
      })));
      hasMore = pageItems.length >= config.pageSize && page < 10_000;
      page += 1;
    }

    return { items, warnings: [] };
  }

  public async extract(discovered: ProductImportDiscoveryResult, context: ProductImportContext): Promise<ProductImportPreviewItemInput[]> {
    return discovered.items.map((item) => {
      const raw = item.raw ?? {};
      const id = item.itemId ?? readString(raw, ["id"]) ?? `${context.jobId}-${discovered.items.indexOf(item)}`;
      const name = readString(raw, ["name", "title", "productName"]) ?? "未命名商品";
      const category = readString(raw, ["category", "categoryName", "type"]) ?? "未分类";
      const spec = readString(raw, ["spec", "specification", "model"]) ?? "默认规格";
      const price = readValue(raw, ["price", "salePrice", "sellingPrice"]);
      const stock = readValue(raw, ["stock", "quantity", "inventory"]);
      return {
        productId: id,
        action: "create",
        confidence: "medium",
        product: {
          id, category, name, spec, description: readString(raw, ["description", "detail", "content"]) ?? "",
          price, stock, status: readBoolean(raw, ["active", "enabled"]) === false ? "inactive" : "active",
          sortOrder: 0,
          attributes: { sourcePlatform: "store_api", sourceUrl: item.url, sourceId: id, sourceJobId: context.jobId, raw }
        },
        diff: {},
        warnings: [],
        sourceUrl: item.url
      };
    });
  }
}

function readItems(body: Record<string, unknown>): StoreProduct[] {
  const value = body.data ?? body.items ?? body.products ?? body.records ?? body.result;
  if (Array.isArray(value)) return value.filter(isRecord);
  if (isRecord(value)) {
    const nested = value.items ?? value.products ?? value.records ?? value.list ?? value.rows ?? value.data;
    return Array.isArray(nested) ? nested.filter(isRecord) : [];
  }
  return [];
}

function readString(value: StoreProduct, keys: string[]): string | undefined {
  for (const key of keys) if (typeof value[key] === "string" && value[key].trim()) return value[key].trim();
  return undefined;
}

function readValue(value: StoreProduct, keys: string[]): string {
  for (const key of keys) if (value[key] !== undefined && value[key] !== null) return String(value[key]);
  return "";
}

function readBoolean(value: StoreProduct, keys: string[]): boolean | undefined {
  for (const key of keys) if (typeof value[key] === "boolean") return value[key];
  return undefined;
}

function isRecord(value: unknown): value is StoreProduct {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
