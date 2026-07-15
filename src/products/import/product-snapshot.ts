import { z } from "zod";

export const PRODUCT_SNAPSHOT_SCHEMA_VERSION = "ecom-product-snapshot/v1" as const;
export const PRODUCT_SNAPSHOT_PLATFORMS = ["1688", "taobao", "tmall", "icbu"] as const;

const shortTextSchema = z.string().trim().max(500);
const requiredShortTextSchema = shortTextSchema.min(1);
const urlSchema = z.string().url().max(2_048);
const moneySchema = z.union([z.string().trim().max(100), z.number().finite().nonnegative()]);
const UNKNOWN_MAX_DEPTH = 6;
const UNKNOWN_MAX_ARRAY_LENGTH = 500;
const UNKNOWN_MAX_OBJECT_KEYS = 100;
const UNKNOWN_MAX_STRING_LENGTH = 10_000;

const boundedUnknownSchema: z.ZodType<unknown> = z.unknown().superRefine((value, context) => {
  validateUnknownValue(value, context, 0);
});
const boundedRecordSchema = z.record(boundedUnknownSchema).superRefine((value, context) => {
  if (Object.keys(value).length > UNKNOWN_MAX_OBJECT_KEYS) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "对象字段数量不能超过 100" });
  }
});

function validateUnknownValue(value: unknown, context: z.RefinementCtx, depth: number): void {
  if (depth > UNKNOWN_MAX_DEPTH) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "嵌套深度不能超过 6 层" });
    return;
  }
  if (typeof value === "string" && value.length > UNKNOWN_MAX_STRING_LENGTH) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "字符串长度不能超过 10000" });
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > UNKNOWN_MAX_ARRAY_LENGTH) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "数组元素数量不能超过 500" });
      return;
    }
    value.forEach((item) => validateUnknownValue(item, context, depth + 1));
    return;
  }
  if (typeof value !== "object" || value === null) return;
  const entries = Object.entries(value);
  if (entries.length > UNKNOWN_MAX_OBJECT_KEYS) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "对象字段数量不能超过 100" });
    return;
  }
  entries.forEach(([, item]) => validateUnknownValue(item, context, depth + 1));
}

const sourceSchema = z.object({
  platform: z.enum(PRODUCT_SNAPSHOT_PLATFORMS),
  url: urlSchema,
  itemId: requiredShortTextSchema
}).strict();

const pricingSchema = z.object({
  current: moneySchema.nullable().optional(),
  original: moneySchema.nullable().optional(),
  currency: z.string().trim().min(1).max(16).optional(),
  unit: shortTextSchema.optional()
}).strict();

const mediaSchema = z.object({
  images: z.array(urlSchema).max(100).default([]),
  videos: z.array(urlSchema).max(20).default([])
}).strict();

const variantSchema = z.object({
  id: requiredShortTextSchema,
  title: shortTextSchema.optional(),
  sku: shortTextSchema.optional(),
  price: moneySchema.nullable().optional(),
  stock: z.number().int().nonnegative().max(1_000_000_000).nullable().optional(),
  available: z.boolean().optional(),
  attributes: boundedRecordSchema.default({})
}).strict();

const sellerSchema = z.object({
  id: shortTextSchema.optional(),
  name: shortTextSchema.optional(),
  shopName: shortTextSchema.optional(),
  url: urlSchema.optional()
}).strict();

const descriptionSchema = z.object({
  text: z.string().max(50_000).default(""),
  html: z.string().max(200_000).optional()
}).strict();

const evidenceSchema = z.object({
  field: requiredShortTextSchema,
  source: requiredShortTextSchema,
  value: z.string().max(10_000).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional()
}).strict();

const diagnosticsSchema = z.object({
  collectorVersion: shortTextSchema.optional(),
  warnings: z.array(z.string().max(1_000)).max(100).default([]),
  errors: z.array(z.string().max(1_000)).max(100).default([]),
  details: boundedRecordSchema.default({})
}).strict();

export const productSnapshotSchema = z.object({
  schemaVersion: z.literal(PRODUCT_SNAPSHOT_SCHEMA_VERSION),
  snapshotId: z.string().uuid(),
  source: sourceSchema,
  capturedAt: z.string().datetime({ offset: true }),
  title: z.string().trim().min(1).max(1_000),
  category: shortTextSchema.optional(),
  pricing: pricingSchema,
  media: mediaSchema,
  attributes: boundedRecordSchema,
  variants: z.array(variantSchema).max(500),
  seller: sellerSchema,
  description: descriptionSchema,
  evidence: z.array(evidenceSchema).max(500),
  diagnostics: diagnosticsSchema
}).strict();

export type ProductSnapshot = z.infer<typeof productSnapshotSchema>;
export type ProductSnapshotPlatform = ProductSnapshot["source"]["platform"];
