import type { ProductAttributeSpec } from "./reference-types.js";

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
