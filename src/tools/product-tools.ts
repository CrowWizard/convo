import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Tool } from "./tool.js";
import type { ProductCatalog, ProductEntry } from "../catalog/product-catalog.js";
import type { RuntimeContext } from "../runtime/runtime-context.js";

const searchProductsInputSchema = z.object({
  query: z.string().min(1).describe("搜索关键词，如产品名、规格、品类"),
  category: z.string().optional().describe("品类筛选，如 ai_api、xianyu、digital"),
  quantity_hint: z.string().optional().describe("量级意向：大量/少量/样品"),
});

const formatProductReplyInputSchema = z.object({
  products: z.array(z.record(z.unknown())).describe("产品列表"),
  quantity_hint: z.string().optional(),
  template: z.string().optional().describe("自定义模板，用 {{field}} 引用字段"),
});

const createOrderInputSchema = z.object({
  product_id: z.string().min(1).describe("产品ID"),
  product_spec: z.string().min(1).describe("产品规格"),
  expected_volume: z.string().optional().describe("预期量级"),
  contact_info: z.string().min(1).describe("联系方式"),
});

const createTestQuotaInputSchema = z.object({
  product_id: z.string().min(1).describe("产品ID"),
  product_spec: z.string().min(1).describe("产品规格"),
  usage_scenario: z.string().optional().describe("使用场景"),
});

export function createProductTools(catalog: ProductCatalog): Tool<unknown>[] {
  return [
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

        return {
          matchType: result.matchType,
          matchCount: result.results.length,
          results: result.results.map(formatProductSummary),
          quantity_hint: parsed.quantity_hint,
        };
      },
    },
    {
      name: "formatProductReply",
      description: "将产品搜索结果格式化为用户友好的回复文本。支持自定义模板。",
      schema: formatProductReplyInputSchema,
      execute: async (input) => {
        const parsed = input as z.infer<typeof formatProductReplyInputSchema>;

        const template = parsed.template ?? defaultTemplate;
        const lines = parsed.products.map((p, index) => renderTemplate(template, { ...p, index: index + 1 }));

        let reply = parsed.products.length > 1
          ? `有的，我这边查到 ${parsed.products.length} 个相关产品：\n\n${lines.join("\n\n")}`
          : `有的，这款我帮您查到了：\n\n${lines.join("\n\n")}`;

        if (parsed.quantity_hint === "大量" || parsed.quantity_hint === "跑量") {
          reply += "\n\n量大可以单独问价，具体看数量和参数要求。";
        }

        reply += "\n\n您要是有具体量程、精度或使用场景，也可以直接发我，我帮您再对一下型号。";

        return { reply };
      },
    },
    {
      name: "createOrder",
      description: "创建采购/下单记录，进入商务对接流程。",
      schema: createOrderInputSchema,
      execute: async (input, context) => {
        const parsed = input as z.infer<typeof createOrderInputSchema>;
        const product = await requireTenantProduct(catalog, context, parsed.product_id);

        if (product === undefined) {
          return productNotFound(parsed.product_id, context.session.tenantId);
        }

        return {
          success: true,
          orderId: `ORD-${randomUUID()}`,
          tenantId: context.session.tenantId,
          productId: parsed.product_id,
          productName: product.name,
          productSpec: parsed.product_spec,
          volume: parsed.expected_volume,
          contact: parsed.contact_info,
        };
      },
    },
    {
      name: "createTestQuota",
      description: "为客户创建免费测试额度。",
      schema: createTestQuotaInputSchema,
      execute: async (input, context) => {
        const parsed = input as z.infer<typeof createTestQuotaInputSchema>;
        const product = await requireTenantProduct(catalog, context, parsed.product_id);

        if (product === undefined) {
          return productNotFound(parsed.product_id, context.session.tenantId);
        }

        return {
          success: true,
          quotaId: `QUOTA-${randomUUID()}`,
          tenantId: context.session.tenantId,
          productId: parsed.product_id,
          productName: product.name,
          productSpec: parsed.product_spec,
          message: `已为 ${parsed.product_spec} 开通测试额度，请查收。`,
        };
      },
    },
  ];
}

async function requireTenantProduct(
  catalog: ProductCatalog,
  context: RuntimeContext,
  productId: string
): Promise<ProductEntry | undefined> {
  return catalog.getById(context.session.tenantId, productId);
}

function productNotFound(productId: string, tenantId: string): Record<string, unknown> {
  return {
    success: false,
    error: "product_not_found",
    tenantId,
    productId,
    message: "当前租户下未找到该产品，无法继续处理。"
  };
}

function formatProductSummary(p: ProductEntry): Record<string, unknown> {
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
    facts,
    skuDetails,
  };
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
