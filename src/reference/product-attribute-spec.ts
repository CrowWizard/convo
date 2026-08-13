import type { ProductAttributeSpec } from "./reference-types.js";

export type ProductLocatorAttributeKey = "material" | "color" | "size";
export type ProductAttributeLocator = {
  key: ProductLocatorAttributeKey;
  rawValue: string;
  normalizedValue: string;
};

export const productAttributeSpecs: ProductAttributeSpec[] = [
  { key: "material", aliases: ["材质", "材料", "木制", "木质", "金属", "塑料"], filterable: true, displayable: true, valueType: "text" },
  { key: "color", aliases: ["颜色", "色", "配色"], filterable: true, displayable: true, valueType: "text" },
  { key: "size", aliases: ["尺寸", "大小", "码数"], filterable: true, displayable: true, valueType: "text" },
  { key: "width", aliases: ["宽度", "宽"], filterable: true, displayable: true, valueType: "number" },
  { key: "weight", aliases: ["重量", "重"], filterable: true, displayable: true, valueType: "number" },
  { key: "capacity", aliases: ["容量", "容积"], filterable: true, displayable: true, valueType: "number" }
];

export function productAttributeForText(text: string): ProductAttributeSpec | undefined {
  return productAttributeSpecs.find((spec) => spec.aliases.some((alias) => text.includes(alias)));
}

const locatorValues: Record<ProductLocatorAttributeKey, Array<[string, string]>> = {
  material: [["不锈钢", "金属"], ["钢制", "金属"], ["木质", "木制"], ["木制", "木制"], ["塑胶", "塑料"], ["塑料", "塑料"], ["皮革", "皮质"], ["皮质", "皮质"], ["纯棉", "棉"], ["棉", "棉"], ["金属", "金属"]],
  color: [["红色", "红"], ["红款", "红"], ["蓝色", "蓝"], ["蓝款", "蓝"], ["黑色", "黑"], ["黑款", "黑"], ["白色", "白"], ["白款", "白"], ["绿色", "绿"], ["黄色", "黄"], ["灰色", "灰"], ["银色", "银"], ["金色", "金"]],
  size: [["XXL", "XXL"], ["XL", "XL"], ["XS", "XS"], ["小号", "小号"], ["中号", "中号"], ["大号", "大号"]]
};

export function locateProductAttribute(text: string): ProductAttributeLocator | undefined {
  const normalized = text.replace(/\s/g, "");
  for (const key of ["material", "color", "size"] as const) {
    const match = locatorValues[key].find(([value]) => normalized.includes(value));
    if (match !== undefined) return { key, rawValue: match[0], normalizedValue: match[1] };
  }
  const sizeMatch = normalized.match(/(\d+(?:\.\d+)?\s*(?:mm|cm|m|码))(?:的|那款|那个)?/i);
  if (sizeMatch?.[1] !== undefined) return { key: "size", rawValue: sizeMatch[1], normalizedValue: sizeMatch[1].replace(/\s/g, "").toLowerCase() };
  return undefined;
}
