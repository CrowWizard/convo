import { productInputSchema, type ProductInput } from "./product-input.js";
import { productSnapshotSchema, type ProductSnapshot } from "./product-snapshot.js";
import type { ProductImportConfidence } from "./product-source-adapter.js";

export type SnapshotAdapterDiagnostic = {
  code: string;
  message: string;
  field?: string;
};

export type SnapshotAdapterResult = {
  ok: true;
  product: ProductInput;
  confidence: ProductImportConfidence;
  warnings: string[];
  diagnostics: SnapshotAdapterDiagnostic[];
} | {
  ok: false;
  confidence: "low";
  warnings: string[];
  diagnostics: SnapshotAdapterDiagnostic[];
};

export function adaptProductSnapshot(
  snapshot: ProductSnapshot,
  tenantId: string,
  jobId: string
): SnapshotAdapterResult {
  const diagnostics: SnapshotAdapterDiagnostic[] = [];
  const collectorDiagnostics = snapshot.diagnostics;
  const warnings = [...collectorDiagnostics.warnings];
  const validatedSnapshot = productSnapshotSchema.safeParse(snapshot);

  if (!validatedSnapshot.success) {
    return {
      ok: false,
      confidence: "low",
      warnings,
      diagnostics: [
        { code: "snapshot_collector_diagnostics", message: JSON.stringify(collectorDiagnostics), field: "diagnostics" },
        ...validatedSnapshot.error.issues.map((issue) => ({
          code: "snapshot_schema_invalid",
          message: issue.message,
          field: issue.path.join(".")
        }))
      ]
    };
  }

  if (tenantId.trim().length === 0 || jobId.trim().length === 0) {
    return {
      ok: false,
      confidence: "low",
      warnings,
      diagnostics: [{
        code: "snapshot_adapter_context_invalid",
        message: "tenantId 和 jobId 不能为空"
      }]
    };
  }

  const value = validatedSnapshot.data;
  const price = formatPrice(value.pricing.current, value.pricing.currency);
  const stock = summarizeStock(value.variants);
  const spec = summarizeSpec(value.variants);
  const description = buildDescription(value.description.text, value.description.html);

  if (price.length === 0) warnings.push("快照未提供当前价格");
  if (stock.length === 0) warnings.push("快照未提供可汇总库存");
  if (value.media.images.length === 0) warnings.push("快照未提供商品图片");
  if (value.variants.length === 0) warnings.push("快照未提供商品规格，已使用默认规格");
  if (description.length === 0) warnings.push("快照未提供商品描述");

  const product = productInputSchema.safeParse({
    id: value.source.itemId,
    category: value.category?.trim() || "other_products",
    name: value.title,
    spec,
    description,
    price,
    stock,
    status: "active",
    sortOrder: 0,
    attributes: {
      source: value.source,
      pricing: value.pricing,
      media: value.media,
      attributes: value.attributes,
      variants: value.variants,
      seller: value.seller,
      evidence: value.evidence,
      diagnostics: value.diagnostics,
      snapshotId: value.snapshotId,
      schemaVersion: value.schemaVersion,
      capturedAt: value.capturedAt,
      sourcePlatform: value.source.platform,
      sourceUrl: value.source.url,
      itemId: value.source.itemId,
      sourceJobId: jobId,
      lastImportedAt: new Date().toISOString(),
      tenantId
    }
  });

  if (!product.success) {
    return {
      ok: false,
      confidence: "low",
      warnings,
      diagnostics: product.error.issues.map((issue) => ({
        code: "product_input_invalid",
        message: issue.message,
        field: issue.path.join(".")
      }))
    };
  }

  diagnostics.push({ code: "snapshot_adapter_succeeded", message: "快照已映射并通过 ProductInput 校验" });

  return {
    ok: true,
    product: product.data,
    confidence: calculateConfidence(value, warnings),
    warnings,
    diagnostics
  };
}

function formatPrice(value: string | number | null | undefined, currency: string | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "number") return `${currency ? `${currency} ` : ""}${value}`;
  return value.trim();
}

function summarizeStock(variants: ProductSnapshot["variants"]): string {
  const quantities = variants
    .filter((variant) => variant.available !== false && variant.stock !== null && variant.stock !== undefined)
    .map((variant) => variant.stock as number);

  return quantities.length > 0 ? String(quantities.reduce((total, quantity) => total + quantity, 0)) : "";
}

function summarizeSpec(variants: ProductSnapshot["variants"]): string {
  if (variants.length === 0) return "默认规格";

  const labels = variants.map((variant) => variant.title?.trim() || variant.sku?.trim() || variant.id);
  const summary = labels.slice(0, 5).join("、");
  return labels.length > 5 ? `${summary} 等 ${labels.length} 款` : summary;
}

function buildDescription(text: string, html: string | undefined): string {
  if (text.trim().length > 0) return text.trim();
  if (html === undefined) return "";

  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function calculateConfidence(snapshot: ProductSnapshot, warnings: string[]): ProductImportConfidence {
  if (warnings.length >= 3) return "low";
  if (warnings.length > 0 || snapshot.evidence.length === 0) return "medium";
  return snapshot.evidence.every((item) => item.confidence === "high") ? "high" : "medium";
}
