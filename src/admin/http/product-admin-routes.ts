import { and, desc, eq, ilike, or } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { AppDatabase } from "../../db/drizzle.js";
import {
  adminAccounts,
  adminSessions,
  productImportJobs,
  productImportPreviewItems,
  productImportSnapshotSessions,
  productImportSnapshotUploads,
  productImportSources,
  productManualTemplates,
  products,
  tenants
} from "../../db/schema/index.js";
import { createProductSourceAdapterRegistry } from "../../products/import/adapter-registry.js";
import { applyPreviewItems, buildPreviewItems } from "../../products/import/diff-apply.js";
import { normalizeProductInput, productInputSchema, productUpdateInputSchema } from "../../products/import/product-input.js";
import type { ProductImportJobQueue } from "../../products/import/product-import-queue.js";
import { PRODUCT_SNAPSHOT_SCHEMA_VERSION, productSnapshotSchema, type ProductSnapshot } from
  "../../products/import/product-snapshot.js";
import { adaptProductSnapshot, type SnapshotAdapterDiagnostic } from "../../products/import/snapshot-adapter.js";
import { extractTaobaoItemId, normalizeTaobaoUrl, type TaobaoPageSnapshot } from
  "../../products/import/taobao-adapter.js";

const SESSION_COOKIE = "convo_admin_session";
const SNAPSHOT_SESSION_DEFAULT_TTL_MINUTES = 5;

const taobaoConfigSchema = z.object({
  shopUrl: z.string().url(),
  categoryUrls: z.array(z.string().url()).default([]),
  itemUrls: z.array(z.string().url()).default([]),
  maxItems: z.number().int().positive().max(500).default(80),
  useCleaner: z.boolean().default(true)
}).strict();

const productImportSourceInputSchema = z.object({
  kind: z.enum(["taobao", "store_api"]),
  name: z.string().min(1),
  url: z.string().url(),
  config: z.record(z.unknown()).optional(),
  syncIntervalMinutes: z.number().int().min(0).max(7 * 24 * 60).optional(),
  status: z.enum(["active", "inactive"]).default("active")
}).strict();

const productListQuerySchema = z.object({
  tenantId: z.string().min(1).optional(),
  q: z.string().optional(),
  category: z.string().optional(),
  status: z.enum(["active", "inactive"]).optional()
}).strict();

const sellerSnapshotSchema = z.object({
  sellerId: z.string().optional(),
  shopId: z.string().optional(),
  shopName: z.string().optional(),
  sellerNick: z.string().optional(),
  sellerType: z.string().optional()
}).strict();

const skuDimensionSnapshotSchema = z.object({
  pid: z.string(),
  name: z.string(),
  values: z.array(z.object({
    vid: z.string(),
    name: z.string(),
    image: z.string().optional(),
    selected: z.boolean().optional(),
    empty: z.boolean().optional()
  }).strict())
}).strict();

const skuDetailSnapshotSchema = z.object({
  skuId: z.string(),
  propPath: z.string().default(""),
  options: z.array(z.object({
    pid: z.string(),
    name: z.string(),
    vid: z.string(),
    value: z.string()
  }).strict()).default([]),
  price: z.string().optional(),
  priceTitle: z.string().optional(),
  promotionPrice: z.string().optional(),
  promotionPriceTitle: z.string().optional(),
  quantity: z.number().int().optional(),
  quantityText: z.string().optional(),
  available: z.boolean(),
  logisticsTime: z.string().optional()
}).strict();

const factSnapshotSchema = z.object({
  key: z.string(),
  value: z.string(),
  source: z.enum(["structured", "dom", "derived", "manual"]).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  answerable: z.boolean().optional(),
  status: z.enum(["approved", "needs_review", "rejected"]).optional(),
  reason: z.string().optional(),
  originalValue: z.string().optional(),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional()
}).strict();

const mediaSnapshotSchema = z.object({
  mainImages: z.array(z.string().url()).default([]),
  descImages: z.array(z.object({ url: z.string().url(), label: z.string().optional() }).strict()).default([])
}).strict();

const taobaoSnapshotSchema = z.object({
  sourceUrl: z.string().url().optional(),
  url: z.string().url().optional(),
  capturedAt: z.string().optional(),
  siteType: z.string().default(""),
  itemId: z.string().default(""),
  title: z.string().default(""),
  subtitle: z.string().default(""),
  metaDescription: z.string().default(""),
  priceText: z.string().default(""),
  stockText: z.string().default(""),
  skuOptions: z.array(z.string()).default([]),
  seller: sellerSnapshotSchema.optional(),
  media: mediaSnapshotSchema.optional(),
  skuDimensions: z.array(skuDimensionSnapshotSchema).default([]),
  skuDetails: z.array(skuDetailSnapshotSchema).default([]),
  facts: z.array(factSnapshotSchema).default([]),
  rawStructuredHints: z.record(z.unknown()).default({}),
  detailAttributes: z.record(z.string()).default({}),
  mainImages: z.array(z.string().url()).default([]),
  descImages: z.array(z.string().url()).default([]),
  images: z.array(z.string().url()).default([]),
  visibleText: z.string().default(""),
  scriptDataHints: z.array(z.record(z.unknown())).default([])
}).passthrough();

const previewItemUpdateSchema = z.object({
  product: productInputSchema,
  warnings: z.array(z.string()).optional()
}).strict();

const productManualTemplateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  itemType: z.enum(["product", "service"]).default("service"),
  content: z.string().trim().min(1).max(12_000)
}).strict();

const snapshotUploadSchema = z.object({
  uploadToken: z.string().min(24),
  snapshot: z.unknown()
}).strict();

const snapshotSessionCreateSchema = z.object({
  expiresInMinutes: z.number().int().positive().max(24 * 60).optional()
}).strict();

type ProductAdminRoutesOptions = {
  db: AppDatabase;
  productImportQueue?: ProductImportJobQueue | undefined;
};

type ProductImportSourceInputBody = z.infer<typeof productImportSourceInputSchema>;

type AdminActor = {
  id: string;
  role: "platform_admin" | "tenant_admin";
  tenantId: string | null;
};

class HttpError extends Error {
  public constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export async function registerProductAdminRoutes(
  app: FastifyInstance,
  options: ProductAdminRoutesOptions
): Promise<void> {
  const { db, productImportQueue } = options;
  const registry = createProductSourceAdapterRegistry();

  app.get("/api/admin/product-import/capabilities", route(async (request) => {
    await requireActor(db, request);
    return registry.capabilities();
  }));

  app.get("/api/admin/product-import/sources", route(async (request) => {
    const actor = await requireActor(db, request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const rows = await db.select().from(productImportSources).where(eq(productImportSources.tenantId, tenantId))
      .orderBy(desc(productImportSources.updatedAt));
    return rows.map(mapSource);
  }));

  app.post("/api/admin/product-import/sources", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const input = parseBody(productImportSourceInputSchema, request.body);
    validateStoreApiInput(input);
    const source = await createSource(db, tenantId, input);
    return mapSource(source);
  }));

  app.put("/api/admin/product-import/sources/:id", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const id = readParam(request, "id");
    const source = await getSourceById(db, id);
    assertTenantAccess(actor, source.tenantId);
    const input = parseBody(productImportSourceInputSchema, request.body);
    validateStoreApiInput(input);
    const config = input.config ?? defaultTaobaoConfig(input.url);
    const rows = await db.update(productImportSources).set({
      name: input.name,
      url: input.url,
      config,
      syncIntervalMinutes: input.syncIntervalMinutes ?? null,
      nextSyncAt: input.syncIntervalMinutes ? new Date(Date.now() + input.syncIntervalMinutes * 60_000) : null,
      status: input.status,
      updatedAt: new Date()
    }).where(eq(productImportSources.id, id)).returning();
    return mapSource(requireRow(rows[0], "source_not_found", "导入来源不存在"));
  }));

  app.post("/api/admin/product-import/sources/:id/run", route(async (request) => {
    const actor = await requireActor(db, request);
    const source = await getSourceById(db, readParam(request, "id"));
    assertTenantAccess(actor, source.tenantId);
    const job = await createJobFromSource(db, source, actor.id);
    await enqueue(productImportQueue, job.id);
    return mapJob(job);
  }));

  app.post("/api/admin/product-import/run", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const input = parseBody(productImportSourceInputSchema, request.body);
    const source = await createSource(db, tenantId, input);
    const job = await createJobFromSource(db, source, actor.id);
    await enqueue(productImportQueue, job.id);
    return mapJob(job);
  }));

  app.put("/api/admin/product-import/sync", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const input = parseBody(productImportSourceInputSchema, request.body);
    validateStoreApiInput(input);
    if (input.kind !== "store_api") throw new HttpError(400, "invalid_sync_source", "API同步导入只支持 store_api");
    const existing = await db.select().from(productImportSources).where(and(
      eq(productImportSources.tenantId, tenantId), eq(productImportSources.kind, "store_api")
    )).limit(1);
    const config = input.config ?? {};
    const nextSyncAt = new Date(Date.now() + (input.syncIntervalMinutes ?? 60) * 60_000);
    const rows = existing[0] === undefined
      ? await db.insert(productImportSources).values({
        tenantId, kind: input.kind, name: "API同步导入", url: input.url, config,
        syncIntervalMinutes: input.syncIntervalMinutes ?? 60, nextSyncAt, status: input.status
      }).returning()
      : await db.update(productImportSources).set({
        name: "API同步导入", url: input.url, config,
        syncIntervalMinutes: input.syncIntervalMinutes ?? 60, nextSyncAt, status: input.status, updatedAt: new Date()
      }).where(eq(productImportSources.id, existing[0].id)).returning();
    return mapSource(requireRow(rows[0], "sync_source_not_found", "API同步配置保存失败"));
  }));

  app.post("/api/admin/product-import/snapshot-sessions", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const input = parseBody(snapshotSessionCreateSchema, request.body);
    const created = await createSnapshotSession(db, tenantId, actor.id, input.expiresInMinutes);
    return created;
  }));

  app.get("/api/admin/product-import/snapshot-sessions", route(async (request) => {
    const actor = await requireActor(db, request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    return listSnapshotSessions(db, tenantId);
  }));

  app.post("/api/admin/product-import/snapshot-sessions/:id/cancel", route(async (request) => {
    const actor = await requireActor(db, request);
    const session = await getSnapshotSessionById(db, readParam(request, "id"));
    assertTenantAccess(actor, session.tenantId);
    if (session.status !== "pending" && session.status !== "uploaded") {
      return mapSnapshotSession(session, undefined, []);
    }
    const rows = await db.update(productImportSnapshotSessions).set({
      status: "expired",
      lastError: "手动作废",
      usedAt: new Date(),
      updatedAt: new Date()
    }).where(eq(productImportSnapshotSessions.id, session.id)).returning();
    return mapSnapshotSession(
      requireRow(rows[0], "snapshot_session_not_found", "快照导入会话不存在"),
      undefined,
      []
    );
  }));

  app.options("/api/admin/product-import/snapshot-sessions/:id/upload", async (_request, reply) => {
    setSnapshotCorsHeaders(reply);
    return reply.status(204).send();
  });

  app.post("/api/admin/product-import/snapshot-sessions/:id/upload", route(async (request, reply) => {
    setSnapshotCorsHeaders(reply);
    assertJsonRequest(request);
    const input = parseBody(snapshotUploadSchema, request.body);
    const job = await uploadSnapshotSession(db, readParam(request, "id"), input.uploadToken, input.snapshot);
    return mapJob(job);
  }));

  app.get("/api/admin/product-import/jobs", route(async (request) => {
    const actor = await requireActor(db, request);
    const query = request.query as Record<string, unknown>;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const sourceId = typeof query.sourceId === "string" && query.sourceId.length > 0 ? query.sourceId : undefined;
    const rows = sourceId === undefined
      ? await db.select().from(productImportJobs).where(eq(productImportJobs.tenantId, tenantId))
        .orderBy(desc(productImportJobs.createdAt))
      : await db.select().from(productImportJobs).where(and(
        eq(productImportJobs.tenantId, tenantId),
        eq(productImportJobs.sourceId, sourceId)
      )).orderBy(desc(productImportJobs.createdAt));
    return rows.map(mapJob);
  }));

  app.get("/api/admin/product-import/jobs/:id", route(async (request) => {
    const actor = await requireActor(db, request);
    const job = await getJobById(db, readParam(request, "id"));
    assertTenantAccess(actor, job.tenantId);
    return mapJob(job);
  }));

  app.get("/api/admin/product-import/jobs/:id/preview", route(async (request) => {
    const actor = await requireActor(db, request);
    const job = await getJobById(db, readParam(request, "id"));
    assertTenantAccess(actor, job.tenantId);
    const rows = await db.select().from(productImportPreviewItems).where(eq(productImportPreviewItems.jobId, job.id));
    return rows.map(mapPreviewItem);
  }));

  app.put("/api/admin/product-import/jobs/:id/preview/:previewItemId", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const job = await getJobById(db, readParam(request, "id"));
    assertTenantAccess(actor, job.tenantId);
    if (job.status !== "succeeded") {
      throw new HttpError(409, "job_not_editable", "只有成功生成预览的任务可以修改预览项");
    }
    const input = parseBody(previewItemUpdateSchema, request.body);
    const row = await updatePreviewItem(db, job, readParam(request, "previewItemId"), input);
    return mapPreviewItem(row);
  }));

  app.post("/api/admin/product-import/jobs/:id/apply", route(async (request) => {
    const actor = await requireActor(db, request);
    const job = await getJobById(db, readParam(request, "id"));
    assertTenantAccess(actor, job.tenantId);
    if (job.status !== "succeeded") {
      throw new HttpError(409, "job_not_succeeded", "只有成功生成预览的任务可以应用");
    }
    const appliedCount = await applyPreviewItems(db, job.tenantId, job.id);
    return { ok: true, appliedCount };
  }));

  app.post("/api/admin/product-import/jobs/:id/cancel", route(async (request) => {
    const actor = await requireActor(db, request);
    const job = await getJobById(db, readParam(request, "id"));
    assertTenantAccess(actor, job.tenantId);
    if (job.status !== "pending") throw new HttpError(409, "job_not_pending", "首期只支持取消 pending 任务");
    const rows = await db.update(productImportJobs).set({
      status: "canceled",
      finishedAt: new Date(),
      updatedAt: new Date()
    })
      .where(eq(productImportJobs.id, job.id)).returning();
    return mapJob(requireRow(rows[0], "job_not_found", "导入任务不存在"));
  }));

  app.get("/api/admin/products", route(async (request) => {
    const actor = await requireActor(db, request);
    const query = parseQuery(productListQuerySchema, request.query);
    const tenantId = await resolveTenantScope(db, actor, query.tenantId, true);
    const conditions = [eq(products.tenantId, tenantId)];
    if (query.status !== undefined) conditions.push(eq(products.status, query.status));
    if (query.category !== undefined && query.category.trim().length > 0) {
      conditions.push(eq(products.category, query.category.trim()));
    }
    if (query.q !== undefined && query.q.trim().length > 0) {
      const pattern = `%${query.q.trim()}%`;
      conditions.push(or(
        ilike(products.id, pattern),
        ilike(products.name, pattern),
        ilike(products.spec, pattern),
        ilike(products.description, pattern)
      )!);
    }
    const rows = await db.select().from(products).where(and(...conditions)).orderBy(products.sortOrder, products.name);
    return rows.map(mapProduct);
  }));

  app.get("/api/admin/product-manual-templates", route(async (request) => {
    const actor = await requireActor(db, request);
    const requestedTenantId = readQueryTenantId(request);
    const visibleConditions = [eq(productManualTemplates.scope, "system")];
    if (actor.role === "tenant_admin") {
      visibleConditions.push(eq(productManualTemplates.ownerAccountId, actor.id));
    } else if (requestedTenantId !== undefined) {
      await assertTenantExists(db, requestedTenantId);
      visibleConditions.push(eq(productManualTemplates.tenantId, requestedTenantId));
    }
    const rows = await db.select().from(productManualTemplates).where(and(
      eq(productManualTemplates.status, "active"),
      or(...visibleConditions)!
    )).orderBy(desc(productManualTemplates.createdAt));
    return rows.map(mapProductManualTemplate);
  }));

  app.post("/api/admin/product-manual-templates", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const input = parseBody(productManualTemplateSchema, request.body);
    const rows = await db.insert(productManualTemplates).values({
      scope: actor.role === "platform_admin" ? "system" : "account",
      tenantId: actor.role === "tenant_admin" ? actor.tenantId : null,
      ownerAccountId: actor.role === "tenant_admin" ? actor.id : null,
      name: input.name.trim(),
      itemType: input.itemType,
      content: input.content.trim(),
      status: "active"
    }).returning();
    return mapProductManualTemplate(requireRow(rows[0], "template_create_failed", "模板创建失败"));
  }));

  app.put("/api/admin/product-manual-templates/:id", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const id = readParam(request, "id");
    const input = parseBody(productManualTemplateSchema, request.body);
    const existing = await db.select().from(productManualTemplates).where(and(
      eq(productManualTemplates.id, id),
      eq(productManualTemplates.status, "active")
    )).limit(1);
    const template = requireRow(existing[0], "template_not_found", "模板不存在");
    if (actor.role === "tenant_admin" && template.ownerAccountId !== actor.id) {
      throw new HttpError(403, "forbidden", "无权修改其他账号的模板");
    }
    const rows = await db.update(productManualTemplates).set({
      name: input.name.trim(),
      itemType: input.itemType,
      content: input.content.trim(),
      updatedAt: new Date()
    }).where(eq(productManualTemplates.id, id)).returning();
    return mapProductManualTemplate(requireRow(rows[0], "template_update_failed", "模板更新失败"));
  }));

  app.post("/api/admin/products", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const input = normalizeProductInput(parseBody(productInputSchema, request.body));
    const existingRows = await db.select({ id: products.id }).from(products).where(and(
      eq(products.tenantId, tenantId),
      eq(products.id, input.id)
    )).limit(1);
    if (existingRows[0] !== undefined) {
      throw new HttpError(409, "product_exists", "商品或服务 ID 已存在，请重新提交");
    }
    const rows = await db.insert(products).values({
      tenantId,
      id: input.id,
      category: input.category,
      name: input.name,
      spec: input.spec,
      description: input.description,
      price: input.price,
      stock: input.stock,
      status: input.status,
      sortOrder: input.sortOrder,
      attributes: input.attributes
    }).returning();
    return mapProduct(requireRow(rows[0], "product_create_failed", "商品或服务创建失败"));
  }));

  app.get("/api/admin/products/:id", route(async (request) => {
    const actor = await requireActor(db, request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const row = await getProductById(db, tenantId, readParam(request, "id"));
    return mapProduct(row);
  }));

  app.put("/api/admin/products/:id", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    await getProductById(db, tenantId, readParam(request, "id"));
    const input = parseBody(productUpdateInputSchema, request.body);
    const rows = await db.update(products).set({ ...input, updatedAt: new Date() })
      .where(and(eq(products.tenantId, tenantId), eq(products.id, readParam(request, "id")))).returning();
    return mapProduct(requireRow(rows[0], "product_not_found", "商品不存在"));
  }));

  app.post("/api/admin/products/:id/inactive", route(async (request) => updateProductStatus(db, request, "inactive")));
  app.post("/api/admin/products/:id/lock", route(async (request) => setProductManualLock(db, request, true)));
  app.post("/api/admin/products/:id/unlock", route(async (request) => setProductManualLock(db, request, false)));
}

function route(handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      return await handler(request, reply);
    } catch (error) {
      return sendError(reply, error);
    }
  };
}

function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof HttpError) {
    return reply.status(error.statusCode).send({ code: error.code, message: error.message, details: error.details });
  }
  return reply.status(500).send({ code: "admin_internal_error", message: "Product Admin API 处理失败" });
}

async function requireActor(db: AppDatabase, request: FastifyRequest): Promise<AdminActor> {
  const token = readSessionCookie(request);
  if (token === undefined) throw new HttpError(401, "unauthorized", "未登录");
  const sessionHash = createHash("sha256").update(token).digest("hex");
  const sessions = await db.select().from(adminSessions).where(eq(adminSessions.id, sessionHash)).limit(1);
  const session = sessions[0];
  if (session === undefined || session.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(401, "unauthorized", "登录已过期");
  }
  const accounts = await db.select().from(adminAccounts).where(eq(adminAccounts.id, session.accountId)).limit(1);
  const account = accounts[0];
  if (account === undefined || account.status !== "active") throw new HttpError(401, "unauthorized", "登录已过期");
  await db.update(adminSessions).set({ lastSeenAt: new Date() }).where(eq(adminSessions.id, sessionHash));
  return { id: account.id, role: account.role as AdminActor["role"], tenantId: account.tenantId };
}

function readSessionCookie(request: FastifyRequest): string | undefined {
  const header = request.headers.cookie;
  if (typeof header !== "string") return undefined;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const index = trimmed.indexOf("=");
    if (index > 0 && trimmed.slice(0, index) === SESSION_COOKIE) return decodeURIComponent(trimmed.slice(index + 1));
  }
  return undefined;
}

function assertJsonRequest(request: FastifyRequest): void {
  const contentType = request.headers["content-type"];
  if (typeof contentType !== "string" || !contentType.toLowerCase().includes("application/json")) {
    throw new HttpError(415, "unsupported_media_type", "写操作必须使用 application/json");
  }
}

function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown): z.output<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, "invalid_request", "请求参数不符合契约", parsed.error.format());
  return parsed.data;
}

function parseQuery<T extends z.ZodTypeAny>(schema: T, query: unknown): z.output<T> {
  const parsed = schema.safeParse(query);
  if (!parsed.success) throw new HttpError(400, "invalid_query", "查询参数不符合契约", parsed.error.format());
  return parsed.data;
}

function readParam(request: FastifyRequest, name: string): string {
  const params = request.params as Record<string, unknown>;
  const value = params[name];
  if (typeof value !== "string" || value.length === 0) throw new HttpError(400, "invalid_param", "路径参数无效");
  return value;
}

function readQueryTenantId(request: FastifyRequest): string | undefined {
  const query = request.query as Record<string, unknown>;
  return typeof query.tenantId === "string" && query.tenantId.length > 0 ? query.tenantId : undefined;
}

async function resolveTenantScope(
  db: AppDatabase,
  actor: AdminActor,
  requestedTenantId: string | undefined,
  required: true
): Promise<string> {
  if (actor.role === "tenant_admin") {
    if (actor.tenantId === null) throw new HttpError(403, "invalid_actor", "租户管理员缺少租户绑定");
    return actor.tenantId;
  }

  if (requestedTenantId !== undefined) {
    await assertTenantExists(db, requestedTenantId);
    return requestedTenantId;
  }

  if (required) {
    const rows = await db.select().from(tenants).orderBy(desc(tenants.createdAt)).limit(1);
    const tenant = rows[0];
    if (tenant === undefined) throw new HttpError(400, "tenant_required", "请先创建或选择租户");
    return tenant.id;
  }

  throw new HttpError(400, "tenant_required", "请先创建或选择租户");
}

async function assertTenantExists(db: AppDatabase, tenantId: string): Promise<void> {
  const rows = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (rows[0] === undefined) throw new HttpError(404, "tenant_not_found", "租户不存在");
}

function assertTenantAccess(actor: AdminActor, tenantId: string): void {
  if (actor.role === "tenant_admin" && actor.tenantId !== tenantId) {
    throw new HttpError(403, "forbidden", "无权访问其他租户");
  }
}

function requireRow<T>(row: T | undefined, code: string, message: string): T {
  if (row === undefined) throw new HttpError(404, code, message);
  return row;
}

async function createSource(db: AppDatabase, tenantId: string, input: ProductImportSourceInputBody) {
    const config = input.config ?? defaultTaobaoConfig(input.url);
  const rows = await db.insert(productImportSources).values({
    tenantId,
    kind: input.kind,
    name: input.name,
    url: input.url,
      config,
      syncIntervalMinutes: input.syncIntervalMinutes ?? null,
      nextSyncAt: input.syncIntervalMinutes ? new Date(Date.now() + input.syncIntervalMinutes * 60_000) : null,
    status: input.status ?? "active"
  }).returning();
  return requireRow(rows[0], "source_create_failed", "导入来源创建失败");
}

function defaultTaobaoConfig(url: string): z.infer<typeof taobaoConfigSchema> {
  return { shopUrl: url, categoryUrls: [], itemUrls: [], maxItems: 80, useCleaner: true };
}

async function getSourceById(db: AppDatabase, id: string) {
  const rows = await db.select().from(productImportSources).where(eq(productImportSources.id, id)).limit(1);
  return requireRow(rows[0], "source_not_found", "导入来源不存在");
}

async function createJobFromSource(db: AppDatabase, source: typeof productImportSources.$inferSelect, actorId: string) {
  const input = { kind: source.kind, name: source.name, url: source.url, config: source.config };
  const rows = await db.insert(productImportJobs).values({
    tenantId: source.tenantId,
    sourceId: source.id,
    kind: source.kind,
    status: "pending",
    input,
    summary: {},
    createdBy: actorId
  }).returning();
  const job = requireRow(rows[0], "job_create_failed", "导入任务创建失败");
  await db.update(productImportSources).set({ lastJobId: job.id, updatedAt: new Date() })
    .where(eq(productImportSources.id, source.id));
  return job;
}

async function createSnapshotSession(
  db: AppDatabase,
  tenantId: string,
  actorId: string,
  expiresInMinutes = SNAPSHOT_SESSION_DEFAULT_TTL_MINUTES
) {
  const uploadToken = randomBytes(32).toString("base64url");
  const rows = await db.insert(productImportSnapshotSessions).values({
    tenantId,
    kind: "taobao",
    status: "pending",
    tokenHash: hashToken(uploadToken),
    createdBy: actorId,
    expiresAt: new Date(Date.now() + expiresInMinutes * 60 * 1000),
    metadata: {}
  }).returning();
  const session = requireRow(rows[0], "snapshot_session_create_failed", "快照导入会话创建失败");
  return mapSnapshotSession(session, uploadToken);
}

async function listSnapshotSessions(db: AppDatabase, tenantId: string) {
  const rows = await db.select().from(productImportSnapshotSessions)
    .where(eq(productImportSnapshotSessions.tenantId, tenantId))
    .orderBy(desc(productImportSnapshotSessions.createdAt))
    .limit(20);
  const result = [];
  for (const row of rows) {
    result.push(mapSnapshotSession(row, undefined, await listSnapshotUploads(db, row.id)));
  }
  return result;
}

async function listSnapshotUploads(db: AppDatabase, sessionId: string) {
  const uploads = await db.select().from(productImportSnapshotUploads)
    .where(eq(productImportSnapshotUploads.sessionId, sessionId))
    .orderBy(desc(productImportSnapshotUploads.createdAt))
    .limit(20);
  const result = [];
  for (const upload of uploads) {
    const previewRows = await db.select().from(productImportPreviewItems)
      .where(eq(productImportPreviewItems.jobId, upload.jobId)).limit(5);
    result.push({
      id: upload.id,
      jobId: upload.jobId,
      sourceUrl: upload.sourceUrl,
      title: upload.title,
      createdAt: upload.createdAt.toISOString(),
      preview: previewRows.map(mapSnapshotPreviewSummary)
    });
  }
  return result;
}

function mapSnapshotPreviewSummary(row: typeof productImportPreviewItems.$inferSelect) {
  return {
    id: row.id,
    productId: row.productId,
    action: row.action,
    confidence: row.confidence,
    productName: typeof row.product.name === "string" ? row.product.name : row.productId,
    spec: typeof row.product.spec === "string" ? row.product.spec : "",
    warnings: Array.isArray(row.warnings) ? row.warnings.map(String) : []
  };
}

async function getSnapshotSessionById(db: AppDatabase, id: string) {
  const rows = await db.select().from(productImportSnapshotSessions)
    .where(eq(productImportSnapshotSessions.id, id)).limit(1);
  return requireRow(rows[0], "snapshot_session_not_found", "快照导入会话不存在");
}

async function uploadSnapshotSession(db: AppDatabase, sessionId: string, uploadToken: string, input: unknown) {
  const sessionRows = await db.select().from(productImportSnapshotSessions)
    .where(eq(productImportSnapshotSessions.id, sessionId)).limit(1);
  const session = requireRow(sessionRows[0], "snapshot_session_not_found", "快照导入会话不存在");
  await validateSnapshotSession(db, session, uploadToken);

  try {
    const snapshot = parseProductSnapshot(input);
    assertSnapshotSource(snapshot);
    const existing = await findSnapshotUpload(db, session.tenantId, snapshot.snapshotId);
    if (existing !== undefined) return getJobById(db, existing.jobId);

    return await processSnapshotUpload(db, session, snapshot);
  } catch (error) {
    const normalized = normalizeSnapshotError(error);
    await db.update(productImportSnapshotSessions).set({ lastError: normalized.message, updatedAt: new Date() })
      .where(eq(productImportSnapshotSessions.id, session.id));
    throw normalized;
  }
}

async function validateSnapshotSession(
  db: AppDatabase,
  session: typeof productImportSnapshotSessions.$inferSelect,
  uploadToken: string
): Promise<void> {
  if (session.status === "expired") throw new HttpError(410, "snapshot_session_expired", "快照导入会话已失效");
  if (session.status === "failed") throw new HttpError(409, "snapshot_session_failed", "快照导入会话已失败，请重新创建");
  if (session.expiresAt.getTime() <= Date.now()) {
    await db.update(productImportSnapshotSessions).set({ status: "expired", updatedAt: new Date() })
      .where(eq(productImportSnapshotSessions.id, session.id));
    throw new HttpError(410, "snapshot_session_expired", "快照导入会话已过期，请在后台重新创建");
  }
  if (session.tokenHash !== hashToken(uploadToken)) {
    throw new HttpError(401, "invalid_snapshot_token", "快照上传 token 无效");
  }
}

function parseProductSnapshot(input: unknown): ProductSnapshot {
  const record = toRecord(input);
  if ("schemaVersion" in record && record.schemaVersion !== PRODUCT_SNAPSHOT_SCHEMA_VERSION) {
    throw new HttpError(400, "snapshot_version_unsupported", "不支持的快照版本");
  }
  const candidate = "schemaVersion" in record ? input : convertLegacySnapshot(input);
  const parsed = productSnapshotSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new HttpError(400, "snapshot_schema_invalid", "快照不符合 ProductSnapshot v1 契约", parsed.error.format());
  }
  return parsed.data;
}

function convertLegacySnapshot(input: unknown): unknown {
  const parsed = taobaoSnapshotSchema.safeParse(input);
  if (!parsed.success) {
    throw new HttpError(400, "snapshot_schema_invalid", "旧版快照不符合兼容契约", parsed.error.format());
  }
  const legacy = normalizeLegacySnapshot(parsed.data);
  const itemId = extractTaobaoItemId(legacy.url) ?? legacy.itemId;
  const platform = legacy.siteType === "tmall" || new URL(legacy.url).hostname.endsWith("tmall.com") ? "tmall" : "taobao";
  return {
    schemaVersion: PRODUCT_SNAPSHOT_SCHEMA_VERSION,
    snapshotId: randomUUID(),
    source: { platform, url: legacy.url, itemId },
    capturedAt: parsed.data.capturedAt && !Number.isNaN(Date.parse(parsed.data.capturedAt))
      ? new Date(parsed.data.capturedAt).toISOString() : new Date().toISOString(),
    title: legacy.title || `淘宝商品 ${itemId}`,
    pricing: { current: legacy.priceText || null, currency: "CNY" },
    media: { images: [...new Set([...legacy.mainImages, ...legacy.descImages, ...legacy.images])], videos: [] },
    attributes: { detailAttributes: legacy.detailAttributes, facts: legacy.facts },
    variants: legacy.skuDetails.map((sku) => ({
      id: sku.skuId,
      title: sku.options.map((option) => option.value).join(" / "),
      price: sku.promotionPrice ?? sku.price ?? null,
      stock: sku.quantity ?? null,
      available: sku.available,
      attributes: Object.fromEntries(sku.options.map((option) => [option.name, option.value]))
    })),
    seller: { id: legacy.seller?.sellerId, name: legacy.seller?.sellerNick, shopName: legacy.seller?.shopName },
    description: { text: legacy.metaDescription || legacy.subtitle || legacy.visibleText },
    evidence: legacy.facts.map((fact) => ({ field: fact.key, source: fact.source ?? "legacy", value: fact.value })),
    diagnostics: { warnings: ["legacy_payload_converted"], errors: [], details: { compatibility: "taobao-v0" } }
  };
}

function normalizeLegacySnapshot(input: z.infer<typeof taobaoSnapshotSchema>): TaobaoPageSnapshot {
  const sourceUrl = input.sourceUrl ?? input.url;
  if (sourceUrl === undefined) throw new HttpError(400, "snapshot_source_invalid", "快照缺少商品 URL");
  const url = normalizeTaobaoUrl(sourceUrl);
  if (url === null) throw new HttpError(400, "snapshot_source_invalid", "旧版快照商品 URL 无效");
  return { ...input, url };
}

function assertSnapshotSource(snapshot: ProductSnapshot): void {
  const hostname = new URL(snapshot.source.url).hostname.toLowerCase();
  const allowed: Record<ProductSnapshot["source"]["platform"], string[]> = {
    "1688": ["1688.com"],
    taobao: ["taobao.com"],
    tmall: ["tmall.com"],
    icbu: ["alibaba.com"]
  };
  if (!allowed[snapshot.source.platform].some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))) {
    throw new HttpError(400, "snapshot_source_invalid", "快照 URL 与来源平台不匹配");
  }
}

async function findSnapshotUpload(db: AppDatabase, tenantId: string, snapshotId: string) {
  const rows = await db.select().from(productImportSnapshotUploads).where(and(
    eq(productImportSnapshotUploads.tenantId, tenantId),
    eq(productImportSnapshotUploads.snapshotId, snapshotId)
  )).limit(1);
  return rows[0];
}

async function processSnapshotUpload(
  db: AppDatabase,
  session: typeof productImportSnapshotSessions.$inferSelect,
  snapshot: ProductSnapshot
) {
  const jobRows = await db.insert(productImportJobs).values({
    tenantId: session.tenantId,
    sourceId: null,
    kind: snapshot.source.platform,
    status: "running",
    input: { mode: "product_snapshot", schemaVersion: snapshot.schemaVersion, snapshotId: snapshot.snapshotId },
    summary: {},
    createdBy: session.createdBy,
    startedAt: new Date()
  }).returning();
  const job = requireRow(jobRows[0], "job_create_failed", "导入任务创建失败");
  let upload: typeof productImportSnapshotUploads.$inferSelect;
  try {
    const uploadRows = await db.insert(productImportSnapshotUploads).values({
      sessionId: session.id,
      jobId: job.id,
      tenantId: session.tenantId,
      schemaVersion: snapshot.schemaVersion,
      snapshotId: snapshot.snapshotId,
      sourcePlatform: snapshot.source.platform,
      sourceItemId: snapshot.source.itemId,
      capturedAt: new Date(snapshot.capturedAt),
      snapshot,
      diagnostics: { collector: snapshot.diagnostics },
      sourceUrl: snapshot.source.url,
      title: snapshot.title
    }).returning();
    upload = requireRow(uploadRows[0], "snapshot_upload_create_failed", "快照保存失败");
  } catch (error) {
    if (!isPostgresUniqueViolation(error)) throw error;
    await db.delete(productImportJobs).where(eq(productImportJobs.id, job.id));
    const existing = await findSnapshotUpload(db, session.tenantId, snapshot.snapshotId);
    if (existing === undefined) throw error;
    return getJobById(db, existing.jobId);
  }

  const adapted = adaptProductSnapshot(snapshot, session.tenantId, job.id);
  if (!adapted.ok) return failSnapshotJob(db, session, job, upload, adapted.diagnostics);

  try {
    await db.update(productImportSnapshotUploads).set({
      normalized: adapted.product,
      diagnostics: { collector: snapshot.diagnostics, adapter: adapted.diagnostics, warnings: adapted.warnings }
    }).where(eq(productImportSnapshotUploads.id, upload.id));
    const previewItems = await buildPreviewItems(db, session.tenantId, [{
      productId: adapted.product.id,
      action: "create",
      confidence: adapted.confidence,
      product: adapted.product,
      existingProduct: null,
      diff: {},
      warnings: adapted.warnings,
      sourceUrl: snapshot.source.url
    }]);
    await saveSnapshotPreview(db, job.id, session.tenantId, upload.id, previewItems);
    return finishSnapshotJob(db, session, job.id, snapshot, previewItems);
  } catch (error) {
    const diagnostics = [{ code: "snapshot_adapter_failed", message: errorMessage(error) }];
    return failSnapshotJob(db, session, job, upload, diagnostics);
  }
}

async function saveSnapshotPreview(
  db: AppDatabase,
  jobId: string,
  tenantId: string,
  uploadId: string,
  items: Awaited<ReturnType<typeof buildPreviewItems>>
): Promise<void> {
  if (items.length === 0) return;
  await db.insert(productImportPreviewItems).values(items.map((item) => ({
    jobId,
    tenantId,
    productId: item.productId,
    action: item.action,
    confidence: item.confidence,
    product: item.product,
    existingProduct: item.existingProduct ?? null,
    diff: item.diff,
    warnings: item.warnings,
    sourceUrl: item.sourceUrl ?? null,
    snapshotUploadId: uploadId
  })));
}

async function finishSnapshotJob(
  db: AppDatabase,
  session: typeof productImportSnapshotSessions.$inferSelect,
  jobId: string,
  snapshot: ProductSnapshot,
  items: Awaited<ReturnType<typeof buildPreviewItems>>
) {
  const finishedAt = new Date();
  const rows = await db.update(productImportJobs).set({
    status: "succeeded",
    summary: summarizePreview(items, 1),
    finishedAt,
    updatedAt: finishedAt
  }).where(eq(productImportJobs.id, jobId)).returning();
  await db.update(productImportSnapshotSessions).set({
    status: "uploaded",
    jobId,
    usedAt: finishedAt,
    lastError: null,
    metadata: { sourceUrl: snapshot.source.url, title: snapshot.title, capturedAt: snapshot.capturedAt },
    updatedAt: finishedAt
  }).where(eq(productImportSnapshotSessions.id, session.id));
  return requireRow(rows[0], "job_not_found", "导入任务不存在");
}

async function failSnapshotJob(
  db: AppDatabase,
  session: typeof productImportSnapshotSessions.$inferSelect,
  job: typeof productImportJobs.$inferSelect,
  upload: typeof productImportSnapshotUploads.$inferSelect,
  diagnostics: SnapshotAdapterDiagnostic[]
): Promise<never> {
  const message = diagnostics.map((item) => item.message).join("；") || "快照适配失败";
  const finishedAt = new Date();
  await db.update(productImportSnapshotUploads).set({
    diagnostics: { collector: toRecord(upload.diagnostics).collector, adapter: diagnostics }
  }).where(eq(productImportSnapshotUploads.id, upload.id));
  await db.update(productImportJobs).set({
    status: "failed", errorCode: "snapshot_adapter_failed", errorMessage: message, finishedAt, updatedAt: finishedAt
  }).where(eq(productImportJobs.id, job.id));
  await db.update(productImportSnapshotSessions).set({ lastError: message, updatedAt: finishedAt })
    .where(eq(productImportSnapshotSessions.id, session.id));
  throw new HttpError(422, "snapshot_adapter_failed", message, diagnostics);
}

function normalizeSnapshotError(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  return new HttpError(500, "snapshot_adapter_failed", errorMessage(error));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "快照处理失败";
}

export function isPostgresUniqueViolation(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;

  while (current !== null && current !== undefined && !seen.has(current)) {
    seen.add(current);
    const record = toRecord(current);
    if (record.code === "23505") return true;
    current = record.cause;
  }
  return false;
}

function summarizePreview(
  items: Array<{ action: string; confidence: string; warnings: string[] }>,
  totalDiscovered: number
) {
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

function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function setSnapshotCorsHeaders(reply: FastifyReply): void {
  reply.header("Access-Control-Allow-Origin", "*");
  reply.header("Access-Control-Allow-Methods", "POST, OPTIONS");
  reply.header("Access-Control-Allow-Headers", "Content-Type");
}

async function enqueue(queue: ProductImportJobQueue | undefined, jobId: string): Promise<void> {
  if (queue === undefined) {
    throw new HttpError(503, "product_import_queue_unavailable", "商品导入队列未启动");
  }
  await queue.enqueue(jobId);
}

async function getJobById(db: AppDatabase, id: string) {
  const rows = await db.select().from(productImportJobs).where(eq(productImportJobs.id, id)).limit(1);
  return requireRow(rows[0], "job_not_found", "导入任务不存在");
}

async function updatePreviewItem(
  db: AppDatabase,
  job: typeof productImportJobs.$inferSelect,
  previewItemId: string,
  input: z.infer<typeof previewItemUpdateSchema>
) {
  const rows = await db.select().from(productImportPreviewItems)
    .where(and(eq(productImportPreviewItems.id, previewItemId), eq(productImportPreviewItems.jobId, job.id)))
    .limit(1);
  const current = requireRow(rows[0], "preview_item_not_found", "导入预览项不存在");
  if (current.tenantId !== job.tenantId) throw new HttpError(403, "forbidden", "预览项租户不匹配");

  const product = productInputSchema.parse(input.product);
  const action = current.action === "invalid" ? inferPreviewAction(current.existingProduct) : current.action;
  const updatedRows = await db.update(productImportPreviewItems).set({
    productId: product.id,
    product,
    action,
    warnings: input.warnings ?? current.warnings,
    diff: diffPreviewProduct(current.existingProduct, product)
  }).where(and(eq(productImportPreviewItems.id, current.id), eq(productImportPreviewItems.jobId, job.id))).returning();
  return requireRow(updatedRows[0], "preview_item_not_found", "导入预览项不存在");
}

function inferPreviewAction(existingProduct: Record<string, unknown> | null): "create" | "update" {
  return existingProduct === null ? "create" : "update";
}

function diffPreviewProduct(existingProduct: Record<string, unknown> | null, product: z.infer<typeof productInputSchema>) {
  if (existingProduct === null) return {};
  const fields: Array<keyof z.infer<typeof productInputSchema>> = [
    "category",
    "name",
    "spec",
    "description",
    "price",
    "stock",
    "status",
    "sortOrder"
  ];
  const diff: Record<string, unknown> = {};
  for (const field of fields) {
    if (existingProduct[field] !== product[field]) diff[field] = { before: existingProduct[field], after: product[field] };
  }
  return diff;
}

async function getProductById(db: AppDatabase, tenantId: string, id: string) {
  const rows = await db.select().from(products)
    .where(and(eq(products.tenantId, tenantId), eq(products.id, id))).limit(1);
  return requireRow(rows[0], "product_not_found", "商品不存在");
}

async function updateProductStatus(db: AppDatabase, request: FastifyRequest, status: "active" | "inactive") {
  const actor = await requireActor(db, request);
  const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
  const id = readParam(request, "id");
  const rows = await db.update(products).set({ status, updatedAt: new Date() })
    .where(and(eq(products.tenantId, tenantId), eq(products.id, id))).returning();
  return mapProduct(requireRow(rows[0], "product_not_found", "商品不存在"));
}

async function setProductManualLock(db: AppDatabase, request: FastifyRequest, manualLock: boolean) {
  const actor = await requireActor(db, request);
  const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
  const id = readParam(request, "id");
  const product = await getProductById(db, tenantId, id);
  const rows = await db.update(products).set({
    attributes: { ...toRecord(product.attributes), manualLock },
    updatedAt: new Date()
  }).where(and(eq(products.tenantId, tenantId), eq(products.id, id))).returning();
  return mapProduct(requireRow(rows[0], "product_not_found", "商品不存在"));
}

function mapSource(row: typeof productImportSources.$inferSelect) {
  const config = { ...row.config };
  if ("token" in config && typeof config.token === "string") config.token = maskSecret(config.token);
  return {
    id: row.id,
    tenantId: row.tenantId,
    kind: row.kind,
    name: row.name,
    url: row.url,
    config,
    status: row.status,
    lastJobId: row.lastJobId,
    syncIntervalMinutes: row.syncIntervalMinutes,
    nextSyncAt: row.nextSyncAt?.toISOString() ?? null,
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function maskSecret(secret: string): string {
  if (secret.length <= 6) return `${secret.slice(0, 2)}******`;
  return `${secret.slice(0, 3)}******${secret.slice(-3)}`;
}

function validateStoreApiInput(input: ProductImportSourceInputBody): void {
  if (input.kind !== "store_api") return;
  const config = input.config ?? {};
  if (typeof config.baseUrl !== "string" || typeof config.storeId !== "string" || typeof config.token !== "string") {
    throw new HttpError(400, "invalid_store_api_config", "商品同步接口需要填写 API 地址、店铺 ID 和 Token");
  }
}

function mapJob(row: typeof productImportJobs.$inferSelect) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    sourceId: row.sourceId,
    kind: row.kind,
    status: row.status,
    input: row.input,
    summary: row.summary,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function mapSnapshotSession(
  row: typeof productImportSnapshotSessions.$inferSelect,
  uploadToken?: string,
  uploads: Array<Record<string, unknown>> = []
) {
  const uploadCode = uploadToken === undefined ? null : `${row.id}.${uploadToken}`;
  return {
    id: row.id,
    tenantId: row.tenantId,
    kind: row.kind,
    status: row.status,
    uploadToken: uploadToken ?? null,
    uploadCode,
    uploadUrl: uploadToken === undefined
      ? null
      : `/api/admin/product-import/snapshot-sessions/${encodeURIComponent(row.id)}/upload`,
    jobId: row.jobId,
    lastError: row.lastError,
    metadata: row.metadata,
    uploads,
    expiresAt: row.expiresAt.toISOString(),
    usedAt: row.usedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString()
  };
}

function mapPreviewItem(row: typeof productImportPreviewItems.$inferSelect) {
  return {
    id: row.id,
    jobId: row.jobId,
    tenantId: row.tenantId,
    productId: row.productId,
    action: row.action,
    confidence: row.confidence,
    product: row.product,
    existingProduct: row.existingProduct,
    diff: row.diff,
    warnings: row.warnings,
    sourceUrl: row.sourceUrl,
    snapshotUploadId: row.snapshotUploadId,
    createdAt: row.createdAt.toISOString()
  };
}

function mapProduct(row: typeof products.$inferSelect) {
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

function mapProductManualTemplate(row: typeof productManualTemplates.$inferSelect) {
  return {
    id: row.id,
    scope: row.scope as "system" | "account",
    tenantId: row.tenantId,
    ownerAccountId: row.ownerAccountId,
    name: row.name,
    itemType: row.itemType as "product" | "service",
    content: row.content,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
