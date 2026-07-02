import type { Product } from "@/lib/endpoints";

export type ProductDisplayField = {
  key: string;
  value: string;
  status?: string;
  answerable?: boolean;
  source?: string;
};

export type ProductDisplaySection = {
  id: "basic" | "options_pricing" | "details" | "customer_required";
  title: string;
  description: string;
  fields: ProductDisplayField[];
};

const BASIC_FACT_KEYS = new Set(["商品标题", "商品ID", "商品 ID", "SPU ID", "店铺", "店铺名", "品牌", "已售", "销量"]);
const OPTION_FACT_KEYS = new Set(["SKU", "skuId", "价格", "优惠前", "店铺优惠后", "库存数", "库存文案", "报价方式", "预约状态"]);

export function buildProductDisplaySections(product: Product): ProductDisplaySection[] {
  const attributes = toRecord(product.attributes);
  const basic = buildBasicFields(product, attributes);
  const optionsPricing = buildOptionsPricingFields(product, attributes);
  const details = buildDetailFields(attributes);
  const customerRequired = buildCustomerRequiredFields(attributes);

  return [
    {
      id: "basic",
      title: "基础信息",
      description: "识别这个商品或服务的关键身份信息。",
      fields: basic
    },
    {
      id: "options_pricing",
      title: "选项与报价",
      description: "客户可选择的规格、SKU、价格、库存或预约状态。",
      fields: optionsPricing
    },
    {
      id: "details",
      title: "详细信息",
      description: "商品参数、服务说明、物流、包装和其他客观资料。",
      fields: details
    },
    {
      id: "customer_required",
      title: "客户需提供信息",
      description: "客服继续沟通、报价、预约或下单前需要向客户收集的信息。",
      fields: customerRequired
    }
  ];
}

function buildBasicFields(product: Product, attributes: Record<string, unknown>): ProductDisplayField[] {
  const seller = toRecord(attributes.seller);
  const fields: ProductDisplayField[] = [
    { key: "类型", value: itemTypeLabel(attributes.itemType) },
    { key: "名称", value: product.name },
    { key: "分类", value: product.category },
    { key: "内部 ID", value: product.id }
  ];
  addField(fields, "商品 ID", attributes.itemId);
  addField(fields, "SPU ID", attributes.spuId);
  addField(fields, "店铺", seller.shopName ?? attributes.shopName);
  addField(fields, "来源平台", attributes.sourcePlatform);
  addField(fields, "来源链接", attributes.sourceUrl);
  addFactFields(fields, getFacts(attributes).filter((fact) => BASIC_FACT_KEYS.has(String(fact.key ?? ""))));
  return uniqueFields(fields);
}

function buildOptionsPricingFields(product: Product, attributes: Record<string, unknown>): ProductDisplayField[] {
  const fields: ProductDisplayField[] = [
    { key: itemTypeLabel(attributes.itemType) === "服务" ? "服务规格" : "规格", value: product.spec },
    { key: itemTypeLabel(attributes.itemType) === "服务" ? "报价方式" : "价格", value: product.price },
    { key: itemTypeLabel(attributes.itemType) === "服务" ? "预约状态" : "库存", value: product.stock }
  ];

  for (const sku of getSkuDetails(attributes)) {
    addField(fields, "skuId", sku.skuId);
    const options = Array.isArray(sku.options) ? sku.options.map(toRecord) : [];
    for (const option of options) addField(fields, String(option.name || "选项"), option.value);
    addField(fields, "价格", sku.promotionPrice || sku.price);
    addField(fields, "库存数", sku.quantity);
    addField(fields, "库存文案", sku.quantityText);
  }

  addFactFields(fields, getFacts(attributes).filter((fact) => OPTION_FACT_KEYS.has(String(fact.key ?? ""))));
  return uniqueFields(fields);
}

function buildDetailFields(attributes: Record<string, unknown>): ProductDisplayField[] {
  const fields: ProductDisplayField[] = [];
  const detailAttributes = toRecord(attributes.detailAttributes);
  for (const [key, value] of Object.entries(detailAttributes)) addField(fields, key, value);
  addFactFields(fields, getFacts(attributes).filter((fact) => {
    const key = String(fact.key ?? "");
    return !BASIC_FACT_KEYS.has(key) && !OPTION_FACT_KEYS.has(key);
  }));
  return uniqueFields(fields);
}

function buildCustomerRequiredFields(attributes: Record<string, unknown>): ProductDisplayField[] {
  const fields: ProductDisplayField[] = [];
  const values = Array.isArray(attributes.serviceFields) ? attributes.serviceFields : [];
  for (const value of values) addField(fields, "需收集", value);
  return fields;
}

function addFactFields(fields: ProductDisplayField[], facts: Array<Record<string, unknown>>): void {
  for (const fact of facts) {
    addField(fields, String(fact.key ?? ""), fact.value, {
      status: typeof fact.status === "string" ? fact.status : undefined,
      answerable: typeof fact.answerable === "boolean" ? fact.answerable : undefined,
      source: typeof fact.source === "string" ? fact.source : undefined
    });
  }
}

function addField(
  fields: ProductDisplayField[],
  key: string,
  value: unknown,
  extra: Partial<ProductDisplayField> = {}
): void {
  const normalized = value === undefined || value === null ? "" : String(value).trim();
  if (key.trim().length === 0 || normalized.length === 0) return;
  fields.push({ key, value: normalized, ...extra });
}

function uniqueFields(fields: ProductDisplayField[]): ProductDisplayField[] {
  const seen = new Set<string>();
  return fields.filter((field) => {
    const key = `${field.key}:${field.value}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function getFacts(attributes: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(attributes.facts) ? attributes.facts.map(toRecord) : [];
}

function getSkuDetails(attributes: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(attributes.skuDetails) ? attributes.skuDetails.map(toRecord) : [];
}

function itemTypeLabel(value: unknown): "商品" | "服务" {
  return value === "service" ? "服务" : "商品";
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
