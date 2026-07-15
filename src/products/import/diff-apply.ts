import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "../../db/drizzle.js";
import { productImportJobs, productImportPreviewItems, products } from "../../db/schema/index.js";
import { normalizeProductInput, productInputSchema, type ProductInput } from "./product-input.js";
import type { ProductImportPreviewItemInput } from "./product-source-adapter.js";

export async function buildPreviewItems(
  db: AppDatabase,
  tenantId: string,
  extracted: ProductImportPreviewItemInput[]
): Promise<ProductImportPreviewItemInput[]> {
  const result: ProductImportPreviewItemInput[] = [];

  for (const item of extracted) {
    const parsed = productInputSchema.safeParse(item.product);
    if (!parsed.success) {
      result.push({
        ...item,
        action: "invalid",
        confidence: "low",
        warnings: [...item.warnings, parsed.error.message]
      });
      continue;
    }

    const existingRows = await db.select().from(products).where(and(
      eq(products.tenantId, tenantId),
      eq(products.id, parsed.data.id)
    )).limit(1);
    const existing = existingRows[0];
    const action = existing === undefined ? "create" : isManualLocked(existing.attributes) ? "skip_locked" : "update";

    result.push({
      ...item,
      productId: parsed.data.id,
      action,
      product: normalizeProductInput(parsed.data),
      existingProduct: existing === undefined ? null : serializeProduct(existing),
      diff: existing === undefined ? {} : diffProduct(existing, parsed.data),
      warnings: action === "skip_locked" ? [...item.warnings, "商品已 manualLock，导入不会覆盖人工字段"] : item.warnings
    });
  }

  return result;
}

export async function applyPreviewItems(db: AppDatabase, tenantId: string, jobId: string): Promise<number> {
  const rows = await db.select().from(productImportPreviewItems).where(eq(productImportPreviewItems.jobId, jobId));
  let appliedCount = 0;

  for (const row of rows) {
    if (row.tenantId !== tenantId || !["create", "update", "skip_locked"].includes(row.action)) continue;
    const parsed = productInputSchema.safeParse(row.product);
    if (!parsed.success) continue;
    const product = normalizeProductInput(parsed.data);
    const existingRows = await db.select().from(products).where(and(
      eq(products.tenantId, tenantId),
      eq(products.id, product.id)
    )).limit(1);
    const existing = existingRows[0];

    if (existing !== undefined && isManualLocked(existing.attributes)) {
      await updateLockedProductSourceFields(db, tenantId, product, existing.attributes);
      appliedCount += 1;
      continue;
    }

    await db.insert(products).values({
      tenantId,
      id: product.id,
      category: product.category,
      name: product.name,
      spec: product.spec,
      description: product.description,
      price: product.price,
      stock: product.stock,
      status: product.status,
      sortOrder: product.sortOrder,
      attributes: product.attributes
    }).onConflictDoUpdate({
      target: [products.tenantId, products.id],
      set: {
        category: product.category,
        name: product.name,
        spec: product.spec,
        description: product.description,
        price: product.price,
        stock: product.stock,
        status: product.status,
        sortOrder: product.sortOrder,
        attributes: product.attributes,
        updatedAt: new Date()
      }
    });
    appliedCount += 1;
  }

  const jobRows = await db.select().from(productImportJobs).where(eq(productImportJobs.id, jobId)).limit(1);
  const summary = toRecord(jobRows[0]?.summary);
  await db.update(productImportJobs).set({
    summary: { ...summary, appliedCount },
    updatedAt: new Date()
  }).where(eq(productImportJobs.id, jobId));

  return appliedCount;
}

export function isManualLocked(attributes: unknown): boolean {
  return toRecord(attributes).manualLock === true;
}

function diffProduct(existing: typeof products.$inferSelect, candidate: ProductInput): Record<string, unknown> {
  const fields: Array<keyof ProductInput> = ["category", "name", "spec", "description", "price", "stock", "status", "sortOrder"];
  const diff: Record<string, unknown> = {};

  for (const field of fields) {
    if (existing[field] !== candidate[field]) {
      diff[field] = { before: existing[field], after: candidate[field] };
    }
  }

  return diff;
}

function serializeProduct(row: typeof products.$inferSelect): Record<string, unknown> {
  return {
    id: row.id,
    tenantId: row.tenantId,
    category: row.category,
    name: row.name,
    spec: row.spec,
    description: row.description,
    price: row.price,
    stock: row.stock,
    status: row.status,
    sortOrder: row.sortOrder,
    attributes: row.attributes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export function sourceAttributePatch(
  attributes: Record<string, unknown>,
  existingAttributes: Record<string, unknown> = {}
): Record<string, unknown> {
  const keys = [
    "sourcePlatform",
    "sourceUrl",
    "sourceId",
    "sourceJobId",
    "itemId",
    "extractionConfidence",
    "extractionWarnings",
    "lastImportedAt",
    "snapshotId",
    "schemaVersion",
    "capturedAt"
  ];
  const patch = Object.fromEntries(keys.filter((key) => key in attributes).map((key) => [key, attributes[key]]));
  const nestedFields = {
    source: ["platform", "url", "itemId"],
    diagnostics: ["collectorVersion", "warnings", "errors", "details"]
  } as const;

  for (const [key, allowedFields] of Object.entries(nestedFields)) {
    if (!(key in attributes)) continue;
    const incoming = toRecord(attributes[key]);
    const filtered = Object.fromEntries(allowedFields.filter((field) => field in incoming).map((field) => [field, incoming[field]]));
    patch[key] = { ...toRecord(existingAttributes[key]), ...filtered };
  }
  return patch;
}

async function updateLockedProductSourceFields(
  db: AppDatabase,
  tenantId: string,
  product: ProductInput,
  existingAttributes: Record<string, unknown>
): Promise<void> {
  await db.update(products).set({
    attributes: { ...existingAttributes, ...sourceAttributePatch(product.attributes, existingAttributes), manualLock: true },
    updatedAt: new Date()
  }).where(and(eq(products.tenantId, tenantId), eq(products.id, product.id)));
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
