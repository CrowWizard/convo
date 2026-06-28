import { access } from "node:fs/promises";
import { z } from "zod";
import { productInputSchema, type ProductInput } from "./product-input.js";
import {
  ProductImportControlledError,
  type ProductImportContext,
  type ProductImportDiscoveryResult,
  type ProductImportPreviewItemInput,
  type ProductImportSourceInput,
  type ProductImportValidationResult,
  type ProductSourceAdapter
} from "./product-source-adapter.js";

const taobaoConfigSchema = z.object({
  shopUrl: z.string().url(),
  categoryUrls: z.array(z.string().url()).default([]),
  itemUrls: z.array(z.string().url()).default([]),
  maxItems: z.number().int().positive().max(500).default(80),
  useCleaner: z.boolean().default(true)
}).strict();

type TaobaoConfig = z.infer<typeof taobaoConfigSchema>;

export class TaobaoProductSourceAdapter implements ProductSourceAdapter {
  public readonly kind = "taobao" as const;

  public isEnabled(): boolean {
    return true;
  }

  public async validateInput(input: ProductImportSourceInput): Promise<ProductImportValidationResult> {
    if (input.kind !== this.kind) {
      return { ok: false, errors: ["来源类型必须是 taobao"] };
    }

    const parsed = taobaoConfigSchema.safeParse({ ...input.config, shopUrl: input.url ?? input.config.shopUrl });
    if (!parsed.success) {
      return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) };
    }

    return {
      ok: true,
      errors: [],
      normalized: {
        kind: this.kind,
        name: input.name.trim(),
        url: parsed.data.shopUrl,
        config: parsed.data
      }
    };
  }

  public async discover(input: ProductImportSourceInput, context: ProductImportContext): Promise<ProductImportDiscoveryResult> {
    const config = taobaoConfigSchema.parse(input.config);
    await assertProfileAvailable(context.env.ITEM_SCRAPE_USER_DATA_DIR);

    const urls = new Set<string>();
    for (const url of [config.shopUrl, ...config.categoryUrls, ...config.itemUrls]) {
      const normalized = normalizeTaobaoUrl(url);
      if (normalized !== null && isTaobaoItemUrl(normalized)) urls.add(normalized);
    }

    if (urls.size === 0) {
      throw new ProductImportControlledError(
        "taobao_discovery_not_implemented",
        "当前后端仅支持从单品 URL 生成预览；店铺和分类自动发现需要补充浏览器抓取实现"
      );
    }

    return {
      items: [...urls].slice(0, config.maxItems).map((url) => {
        const itemId = extractTaobaoItemId(url);
        return itemId === null ? { url } : { url, itemId };
      }),
      warnings: []
    };
  }

  public async extract(discovered: ProductImportDiscoveryResult, context: ProductImportContext): Promise<ProductImportPreviewItemInput[]> {
    return discovered.items.map((item, index) => {
      const itemId = item.itemId ?? `taobao-${index + 1}`;
      const product = buildPlaceholderProduct(item.url, itemId, context.jobId, context.tenantId);
      const parsed = productInputSchema.parse(product);

      return {
        productId: parsed.id,
        action: "create",
        confidence: "low",
        product: parsed,
        existingProduct: null,
        diff: {},
        warnings: ["当前仅从淘宝 URL 生成低置信度预览，请确认后再应用", ...discovered.warnings],
        sourceUrl: item.url
      };
    });
  }
}

export function normalizeTaobaoUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    url.hash = "";
    const id = url.searchParams.get("id") ?? extractTaobaoItemId(value);
    if (id !== null) {
      return `https://item.taobao.com/item.htm?id=${encodeURIComponent(id)}`;
    }
    return url.toString();
  } catch {
    return null;
  }
}

export function extractTaobaoItemId(value: string): string | null {
  try {
    const id = new URL(value).searchParams.get("id");
    return id !== null && id.trim().length > 0 ? id.trim() : null;
  } catch {
    const matched = /(?:id=|itemId=)(\d+)/.exec(value);
    return matched?.[1] ?? null;
  }
}

export function isTaobaoItemUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return /(^|\.)(taobao|tmall)\.com$/.test(url.hostname) && extractTaobaoItemId(value) !== null;
  } catch {
    return false;
  }
}

async function assertProfileAvailable(path: string | undefined): Promise<void> {
  if (path === undefined) {
    throw new ProductImportControlledError("taobao_profile_missing", "未配置 ITEM_SCRAPE_USER_DATA_DIR，无法使用服务端淘宝登录态");
  }

  try {
    await access(path);
  } catch {
    throw new ProductImportControlledError("taobao_profile_missing", "ITEM_SCRAPE_USER_DATA_DIR 不存在或不可读，请在服务端重新准备淘宝登录态");
  }
}

function buildPlaceholderProduct(sourceUrl: string, itemId: string, jobId: string, tenantId: string): ProductInput {
  const now = new Date().toISOString();
  return {
    id: `taobao-${itemId}`,
    category: "other_products",
    name: `淘宝商品 ${itemId}`,
    spec: itemId,
    description: "由淘宝单品 URL 生成的低置信度候选商品，请在后台维护页补全。",
    price: "",
    stock: "",
    status: "active",
    sortOrder: 0,
    attributes: {
      sourcePlatform: "taobao",
      sourceUrl,
      sourceJobId: jobId,
      itemId,
      extractionConfidence: "low",
      extractionWarnings: ["未执行页面详情抽取"],
      lastImportedAt: now,
      tenantId
    }
  };
}
