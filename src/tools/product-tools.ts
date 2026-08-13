import { z } from "zod";
import type { CommercialEvidence } from "../policy/evidence/commercial-evidence.js";
import type { Tool } from "./tool.js";
import type { ProductCatalog, ProductEntry } from "../catalog/product-catalog.js";
import type { RuntimeContext } from "../runtime/runtime-context.js";

const searchProductsInputSchema = z.object({
  query: z.string().min(1).describe("搜索关键词，如产品名、规格、品类"),
  category: z.string().optional().describe("品类筛选，如 ai_api、xianyu、digital"),
  quantity_hint: z.string().optional().describe("量级意向：大量/少量/样品"),
});

const getProductByIdInputSchema = z.object({
  productId: z.string().min(1).describe("当前租户商品 ID")
});

const compareProductsInputSchema = z.object({
  productIds: z.array(z.string().min(1)).min(2).max(2).optional()
});

const listActiveProductsInputSchema = z.object({
  limit: z.number().int().min(1).max(2).default(2),
  category: z.string().optional()
});

const formatProductReplyInputSchema = z.object({
  products: z.array(z.record(z.unknown())).describe("产品列表"),
  quantity_hint: z.string().optional(),
  template: z.string().optional().describe("自定义模板，用 {{field}} 引用字段"),
});

export function createProductTools(catalog: ProductCatalog): Tool<unknown>[] {
  return [
    {
      name: "compareProducts",
      description: "对比当前租户两款有效商品的名称、规格、价格和库存；未传商品 ID 时使用最近一次商品目录结果。",
      schema: compareProductsInputSchema,
      execute: async (input, context) => {
        const parsed = compareProductsInputSchema.parse(input);
        const ids = parsed.productIds ?? readRecentProductIds(context);
        const products = await Promise.all(ids.slice(0, 2).map((id) => catalog.getById(context.session.tenantId, id)));
        const valid = products.filter((product): product is ProductEntry => product !== undefined && product.status === "active");
        if (valid.length < 2) return { reply: "您把要比较的两款商品发我，我帮您看看功能和价格。" };
        const featureSets = valid.map((product) => new Set(readProductFeatures(product).split("、").filter(Boolean)));
        const firstFeatures = featureSets[0] ?? new Set<string>();
        const firstProduct = valid[0];
        const secondProduct = valid[1];
        const commonFeatures = [...firstFeatures].filter((feature) => featureSets.every((features) => features.has(feature)));
        const differences = firstProduct !== undefined && secondProduct !== undefined
          ? `第一款是${titleDifference(firstProduct.name, secondProduct.name)}；第二款是${titleDifference(secondProduct.name, firstProduct.name)}`
          : "商品标题信息没有明显差异";
        const priceText = valid.every((product) => product.price.trim().length > 0)
          ? `价格上，第一款是${firstProduct?.price}，第二款是${secondProduct?.price}。`
          : "商品资料里暂时没有完整价格，所以价格差异还无法确认。";
        const featureText = commonFeatures.length > 0 ? `这两款的功能基本一样，都支持${commonFeatures.join("、")}。` : "这两款的功能信息目前不够完整，暂时无法确认共同功能。";
        return { reply: `${featureText}\n\n目前能确认的区别是，${differences}。${priceText}\n\n如果您主要看功能，两款都可以；如果您在意具体差异，建议再确认一下商品详情。` };
      }
    },
    {
      name: "listActiveProducts",
      description: "列出当前租户所有 active 商品，用于首次介绍商品目录并引导客户选择感兴趣的商品。",
      schema: listActiveProductsInputSchema,
      execute: async (input, context) => {
        const parsed = listActiveProductsInputSchema.parse(input);
        const products = (await catalog.list(context.session.tenantId, parsed.category))
          .filter((product) => product.status === "active")
          .sort(compareRecommendedProducts);
        const selected = products.slice(0, parsed.limit);
        const evidence = selected.flatMap((product) => createCatalogEvidence(product));
        context.temp.commercialEvidence.push(...evidence);
        return {
          matchType: products.length === 0 ? "none" : selected.length === 1 ? "single" : "multiple",
          matchCount: products.length,
          totalCount: products.length,
          shownCount: selected.length,
          hasMore: products.length > selected.length,
          results: selected.map(formatProductSummary),
          evidence
        };
      }
    },
    {
      name: "searchProducts",
      description: "根据关键词模糊搜索产品目录，支持按品类筛选。返回匹配结果数量和类型（single/multiple/none）。",
      schema: searchProductsInputSchema,
      execute: async (input, context) => {
        const parsed = input as z.infer<typeof searchProductsInputSchema>;

        const result = await catalog.search(
          context.session.tenantId,
          parsed.query,
          parsed.category
        );

        const evidence = result.results.flatMap((product) => createCatalogEvidence(product));
        context.temp.commercialEvidence.push(...evidence);

        return {
          matchType: result.matchType,
          matchCount: result.results.length,
          subjectKey: result.matchType === "single" ? result.results[0]?.id : undefined,
          results: result.results.map(formatProductSummary),
          evidence,
          quantity_hint: parsed.quantity_hint,
        };
      },
    },
    {
      name: "getProductById",
      description: "按当前租户商品 ID 查询有效商品，并返回商品和可售 SKU 的结构化商业证据。",
      schema: getProductByIdInputSchema,
      execute: async (input, context) => {
        const parsed = input as z.infer<typeof getProductByIdInputSchema>;
        const product = await catalog.getById(context.session.tenantId, parsed.productId);

        if (product === undefined || product.status !== "active") {
          return { found: false, productId: parsed.productId, evidence: [] };
        }

        const evidence = createCatalogEvidence(product);
        context.temp.commercialEvidence.push(...evidence);
        return {
          found: true,
          product: formatProductSummary(product),
          evidence
        };
      }
    },
    {
      name: "formatProductReply",
      description: "将产品搜索结果格式化为用户友好的回复文本。支持自定义模板。",
      schema: formatProductReplyInputSchema,
      execute: async (input) => {
        const parsed = input as z.infer<typeof formatProductReplyInputSchema>;

        const template = parsed.template ?? defaultTemplate;
        const lines = parsed.products.map((p, index) => renderTemplate(template, { ...p, index: index + 1 }));

        const reply = parsed.products.length > 1
          ? `有的，我这边查到 ${parsed.products.length} 个相关产品：\n\n${lines.join("\n\n")}`
          : `有的，这款我帮您查到了：\n\n${lines.join("\n\n")}`;

        return { reply };
      },
    },
  ];
}

function readProductFeatures(product: ProductEntry): string {
  const attributes = product.attributes;
  const values = [attributes.features, attributes.feature, attributes.functions, attributes.sellingPoints, product.description]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  if (values.length > 0) return values.join("；");
  const titleFeatures = ["心率", "血氧", "睡眠监测", "遥控拍照"].filter((feature) => product.name.includes(feature));
  return titleFeatures.join("、");
}

function titleDifference(current: string, other: string): string {
  const currentParts = current.split(/\s+/).filter((part) => part.length > 0 && !other.includes(part));
  return currentParts.length > 0 ? `标题中标注了${currentParts.join("、")}` : "标题信息没有明显差异";
}

function readRecentProductIds(context: RuntimeContext): string[] {
  const values = context.session.slots.matched_products;
  if (!Array.isArray(values)) return [];
  return values.slice(0, 2).flatMap((value) => {
    if (typeof value !== "object" || value === null) return [];
    const id = (value as Record<string, unknown>).id;
    return typeof id === "string" ? [id] : [];
  });
}

function compareRecommendedProducts(left: ProductEntry, right: ProductEntry): number {
  const leftAttributes = left.attributes;
  const rightAttributes = right.attributes;
  const leftFeatured = leftAttributes.featured === true ? 0 : 1;
  const rightFeatured = rightAttributes.featured === true ? 0 : 1;
  if (leftFeatured !== rightFeatured) return leftFeatured - rightFeatured;
  const leftRank = numberAttribute(leftAttributes.recommendationRank);
  const rightRank = numberAttribute(rightAttributes.recommendationRank);
  if (leftRank !== rightRank) return leftRank - rightRank;
  return left.name.localeCompare(right.name, "zh-CN");
}

function numberAttribute(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}

function createCatalogEvidence(product: ProductEntry): CommercialEvidence[] {
  const observedAt = new Date().toISOString();
  const evidence: CommercialEvidence[] = [];

  if (product.price.trim().length > 0) {
    evidence.push({
      id: `catalog:${product.tenantId}:${product.id}:listed-price`,
      claim: "listed_price",
      subject: {
        tenantId: product.tenantId,
        productId: product.id,
        subjectKey: product.id
      },
      classification: "catalog_product_fact",
      status: "authoritative",
      value: { text: product.price.trim() },
      source: { sourceId: `product:${product.id}` },
      observedAt,
      constraints: []
    });
  }

  for (const sku of getAvailableSkuDetails(product.attributes)) {
    const skuId = typeof sku.skuId === "string" ? sku.skuId.trim() : "";
    const price = stringValue(sku.promotionPrice) ?? stringValue(sku.price);

    if (skuId.length === 0 || price === undefined) continue;
    evidence.push({
      id: `catalog:${product.tenantId}:${product.id}:sku:${skuId}:current-price`,
      claim: "current_sku_price",
      subject: {
        tenantId: product.tenantId,
        productId: product.id,
        skuId,
        subjectKey: `${product.id}:${skuId}`
      },
      classification: "catalog_sku_fact",
      status: "authoritative",
      value: { text: price },
      source: { sourceId: `product:${product.id}:sku:${skuId}` },
      observedAt,
      constraints: []
    });
  }

  return evidence;
}

export function formatProductSummary(p: ProductEntry): Record<string, unknown> {
  const facts = getAnswerableFacts(p.attributes);
  const skuDetails = getAvailableSkuDetails(p.attributes);
  return {
    id: p.id,
    name: p.name,
    spec: p.spec,
    category: p.category,
    price: p.price,
    stock: p.stock,
    description: p.description,
    referenceHints: pickReferenceAttributes(p.attributes),
    referenceAttributes: pickReferenceAttributes(p.attributes),
    facts,
    skuDetails,
  };
}

export function currentProductAttribute(summary: Record<string, unknown>, key: "material" | "color" | "size"): string[] {
  const aliases: Record<typeof key, string[]> = {
    material: ["material", "材质", "材料"],
    color: ["color", "颜色", "色"],
    size: ["size", "尺寸", "大小", "码数"]
  };
  const facts = Array.isArray(summary.facts) ? summary.facts.map(toRecord) : [];
  const factValues = facts
    .filter((fact) => aliases[key].some((alias) => String(fact.key ?? "").toLowerCase().includes(alias)))
    .map((fact) => stringValue(fact.value))
    .filter((value): value is string => value !== undefined);
  if (factValues.length > 0) return [...new Set(factValues)];
  if (key === "material") return [];
  const details = Array.isArray(summary.skuDetails) ? summary.skuDetails.map(toRecord) : [];
  const optionValues = details.flatMap((detail) => Array.isArray(detail.options) ? detail.options.map(toRecord) : [])
    .filter((option) => aliases[key].some((alias) => String(option.key ?? option.name ?? option.type ?? "").toLowerCase().includes(alias)))
    .map((option) => stringValue(option.value))
    .filter((value): value is string => value !== undefined);
  return [...new Set(optionValues)];
}

function pickReferenceAttributes(attributes: Record<string, unknown>): Record<string, unknown> {
  const supported = ["material", "color", "size", "width", "weight", "capacity"];
  return Object.fromEntries(supported.flatMap((key) => attributes[key] === undefined ? [] : [[key, attributes[key]]]));
}

const defaultTemplate = "{{index}}. {{name}}\n规格：{{spec}}\n价格：{{price}}\n库存：{{stock}}{{#description}}\n说明：{{description}}{{/description}}{{#factsText}}\n可回复信息：{{factsText}}{{/factsText}}{{#skuText}}\n可售 SKU：{{skuText}}{{/skuText}}";

function renderTemplate(template: string, data: Record<string, unknown>): string {
  const renderedData = {
    ...data,
    factsText: renderFacts(data.facts),
    skuText: renderSkuDetails(data.skuDetails)
  };
  let result = template;

  result = result.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const value = renderedData[key as keyof typeof renderedData];
    return value !== undefined && value !== null ? String(value) : "";
  });

  const conditionalRegex = /\{\{#(\w+)\}\}(.*?)\{\{\/\1\}\}/g;
  result = result.replace(conditionalRegex, (_, key, content) => {
    const value = renderedData[key as keyof typeof renderedData];
    if (value !== undefined && value !== null && String(value).length > 0) {
      return content;
    }
    return "";
  });

  return result.replace(/\s{2,}/g, " ").trim();
}

function getAnswerableFacts(attributes: Record<string, unknown>): Array<{ key: string; value: string }> {
  const facts = Array.isArray(attributes.facts) ? attributes.facts : [];
  return facts
    .map(toRecord)
    .filter((fact) => fact.answerable === true && fact.status === "approved")
    .filter((fact) => !isUnsafeFact(fact))
    .map((fact) => ({ key: String(fact.key ?? ""), value: String(fact.value ?? "") }))
    .filter((fact) => fact.key.length > 0 && fact.value.length > 0);
}

function getAvailableSkuDetails(attributes: Record<string, unknown>): Array<Record<string, unknown>> {
  const details = Array.isArray(attributes.skuDetails) ? attributes.skuDetails : [];
  return details.map(toRecord).filter(isAvailableSku);
}

function renderFacts(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .map(toRecord)
    .map((fact) => `${String(fact.key ?? "")}: ${String(fact.value ?? "")}`)
    .filter((text) => !/^:\s*$/.test(text))
    .slice(0, 12)
    .join("；");
}

function renderSkuDetails(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .map(toRecord)
    .map((detail) => {
      const options = Array.isArray(detail.options)
        ? detail.options.map(toRecord).map((option) => String(option.value ?? "")).filter(Boolean).join("/")
        : String(detail.skuId ?? "");
      const price = String(detail.promotionPrice || detail.price || "");
      const stock = detail.quantity !== undefined ? `${String(detail.quantity)}件` : String(detail.quantityText ?? "有货");
      return `${options}${price ? ` ${price}` : ""} ${stock}`.trim();
    })
    .filter((text) => text.length > 0)
    .slice(0, 8)
    .join("；");
}

function stringValue(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const result = String(value).trim();
  return result.length > 0 ? result : undefined;
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function isUnsafeFact(fact: Record<string, unknown>): boolean {
  const key = String(fact.key ?? "");
  const value = String(fact.value ?? "");
  const text = `${key} ${value}`;
  if (value.length < 2) return true;
  if (/^(参数信息|图文详情|用户评价|商品详情|展开全部|查看全部|请选择)$/.test(value)) return true;
  return /详见包装|见包装|以包装为准|咨询客服|以实物为准|随机|约|可能|预计/.test(value)
    && /配料|食品添加剂|生产日期|保质期|认证|适用人群|过敏原|执行标准|许可证/.test(text);
}

function isAvailableSku(detail: Record<string, unknown>): boolean {
  if (detail.available !== true) return false;
  if (detail.quantity === 0) return false;
  return !/无货|缺货|已售罄|暂时售罄|卖光|下架/.test(String(detail.quantityText ?? ""));
}
