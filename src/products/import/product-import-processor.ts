import { and, eq } from "drizzle-orm";
import type { AppEnv } from "../../config/env.js";
import type { AppDatabase } from "../../db/drizzle.js";
import { productImportJobs, productImportPreviewItems, productImportSources, products, tenantFlowVersions, tenants } from "../../db/schema/index.js";
import { createProductSourceAdapterRegistry } from "./adapter-registry.js";
import { applyPreviewItems, buildPreviewItems } from "./diff-apply.js";
import { createRecommendedServiceFlows } from "../../flow/recommended-service-flow-factory.js";
import {
  ProductImportControlledError,
  type ProductImportSourceInput,
  type ProductSourceKind
} from "./product-source-adapter.js";

export class ProductImportProcessor {
  private readonly registry = createProductSourceAdapterRegistry();

  public constructor(private readonly db: AppDatabase, private readonly env: AppEnv) {}

  public async process(jobId: string): Promise<void> {
    const jobRows = await this.db.select().from(productImportJobs).where(eq(productImportJobs.id, jobId)).limit(1);
    const job = jobRows[0];
    if (job === undefined || job.status !== "pending") return;

    await this.db.update(productImportJobs).set({ status: "running", startedAt: new Date(), updatedAt: new Date() })
      .where(eq(productImportJobs.id, jobId));

    try {
      const input = job.input as ProductImportSourceInput;
      const adapter = this.registry.get(job.kind as ProductSourceKind);
      if (adapter === undefined || !adapter.isEnabled()) {
        throw new ProductImportControlledError("source_not_supported", "当前来源类型尚未启用");
      }

      const validation = await adapter.validateInput(input);
      if (!validation.ok || validation.normalized === undefined) {
        throw new ProductImportControlledError("invalid_source_config", validation.errors.join("; "));
      }

      const context = { tenantId: job.tenantId, jobId, db: this.db, env: this.env };
      const discovered = await adapter.discover(validation.normalized, context);
      const extracted = await adapter.extract(discovered, context);
      const previewItems = await buildPreviewItems(this.db, job.tenantId, extracted);

      await this.db.delete(productImportPreviewItems).where(eq(productImportPreviewItems.jobId, jobId));
      if (previewItems.length > 0) {
        await this.db.insert(productImportPreviewItems).values(previewItems.map((item) => ({
          jobId,
          tenantId: job.tenantId,
          productId: item.productId,
          action: item.action,
          confidence: item.confidence,
          product: item.product,
          existingProduct: item.existingProduct ?? null,
          diff: item.diff,
          warnings: item.warnings,
          sourceUrl: item.sourceUrl ?? null
        })));
      }

      await this.db.update(productImportJobs).set({
        status: "succeeded",
        summary: summarize(previewItems, discovered.items.length),
        finishedAt: new Date(),
        updatedAt: new Date()
      }).where(eq(productImportJobs.id, jobId));
      if (job.kind === "store_api") {
        const appliedCount = await applyPreviewItems(this.db, job.tenantId, jobId);
        await this.db.update(productImportJobs).set({
          summary: { ...summarize(previewItems, discovered.items.length), appliedCount },
          updatedAt: new Date()
        }).where(eq(productImportJobs.id, jobId));
        await ensureTenantServiceFlow(this.db, job.tenantId);
      }
      if (job.sourceId !== null) {
        await this.db.update(productImportSources).set({ lastSyncedAt: new Date(), updatedAt: new Date() })
          .where(eq(productImportSources.id, job.sourceId));
      }
    } catch (error) {
      const controlled = error instanceof ProductImportControlledError;
      await this.db.update(productImportJobs).set({
        status: "failed",
        errorCode: controlled ? error.code : "product_import_failed",
        errorMessage: error instanceof Error ? error.message : "商品导入失败",
        finishedAt: new Date(),
        updatedAt: new Date()
      }).where(eq(productImportJobs.id, jobId));
    }
  }
}

async function ensureTenantServiceFlow(db: AppDatabase, tenantId: string): Promise<void> {
  const tenantRows = await db.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const productRows = await db.select({ category: products.category, attributes: products.attributes }).from(products)
    .where(and(eq(products.tenantId, tenantId), eq(products.status, "active")));
  const serviceProducts = productRows.flatMap((product) => {
    const attributes = toRecord(product.attributes);
    const serviceFields = attributes.serviceFields;
    const hasServiceFields = Array.isArray(serviceFields) && serviceFields.some((field) =>
      typeof field === "string" && field.trim().length > 0
    );
    return attributes.itemType === "service" || hasServiceFields
      ? [{ category: product.category, serviceFields }]
      : [];
  });
  const generated = createRecommendedServiceFlows({
    businessContext: toRecord(tenantRows[0]?.settings).businessContext,
    products: serviceProducts
  });
  const existingRows = await db.select({ flowName: tenantFlowVersions.flowName }).from(tenantFlowVersions)
    .where(eq(tenantFlowVersions.tenantId, tenantId));
  const existingNames = new Set(existingRows.map((row) => row.flowName));
  for (const definition of generated.flows) {
    if (existingNames.has(definition.name)) continue;
    await db.insert(tenantFlowVersions).values({ tenantId, flowName: definition.name, version: 1, status: "draft", definition })
      .onConflictDoNothing({ target: [tenantFlowVersions.tenantId, tenantFlowVersions.flowName, tenantFlowVersions.version] });
  }
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function summarize(items: Array<{ action: string; confidence: string; warnings: string[] }>, totalDiscovered: number) {
  return {
    totalDiscovered,
    totalPreview: items.length,
    newCount: items.filter((item) => item.action === "create").length,
    updateCount: items.filter((item) => item.action === "update").length,
    warningCount: items.filter((item) => item.warnings.length > 0).length,
    lowConfidenceCount: items.filter((item) => item.confidence === "low").length,
    appliedCount: 0
  };
}
