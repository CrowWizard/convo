import { and, desc, eq, ilike, or } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { AppDatabase } from "../../db/drizzle.js";
import {
  adminAccounts,
  adminSessions,
  productImportJobs,
  productImportPreviewItems,
  productImportSources,
  products,
  tenants
} from "../../db/schema/index.js";
import { createProductSourceAdapterRegistry } from "../../products/import/adapter-registry.js";
import { applyPreviewItems } from "../../products/import/diff-apply.js";
import { productInputSchema, productUpdateInputSchema } from "../../products/import/product-input.js";
import type { ProductImportJobQueue } from "../../products/import/product-import-queue.js";

const SESSION_COOKIE = "convo_admin_session";

const taobaoConfigSchema = z.object({
  shopUrl: z.string().url(),
  categoryUrls: z.array(z.string().url()).default([]),
  itemUrls: z.array(z.string().url()).default([]),
  maxItems: z.number().int().positive().max(500).default(80),
  useCleaner: z.boolean().default(true)
}).strict();

const productImportSourceInputSchema = z.object({
  kind: z.literal("taobao"),
  name: z.string().min(1),
  url: z.string().url(),
  config: taobaoConfigSchema.optional(),
  status: z.enum(["active", "inactive"]).default("active")
}).strict();

const productListQuerySchema = z.object({
  tenantId: z.string().min(1).optional(),
  q: z.string().optional(),
  category: z.string().optional(),
  status: z.enum(["active", "inactive"]).optional()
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

export async function registerProductAdminRoutes(app: FastifyInstance, options: ProductAdminRoutesOptions): Promise<void> {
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
    const config = input.config ?? defaultTaobaoConfig(input.url);
    const rows = await db.update(productImportSources).set({
      name: input.name,
      url: input.url,
      config,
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

  app.get("/api/admin/product-import/jobs", route(async (request) => {
    const actor = await requireActor(db, request);
    const query = request.query as Record<string, unknown>;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const sourceId = typeof query.sourceId === "string" && query.sourceId.length > 0 ? query.sourceId : undefined;
    const rows = sourceId === undefined
      ? await db.select().from(productImportJobs).where(eq(productImportJobs.tenantId, tenantId)).orderBy(desc(productImportJobs.createdAt))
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

  app.post("/api/admin/product-import/jobs/:id/apply", route(async (request) => {
    const actor = await requireActor(db, request);
    const job = await getJobById(db, readParam(request, "id"));
    assertTenantAccess(actor, job.tenantId);
    if (job.status !== "succeeded") throw new HttpError(409, "job_not_succeeded", "只有成功生成预览的任务可以应用");
    const appliedCount = await applyPreviewItems(db, job.tenantId, job.id);
    return { ok: true, appliedCount };
  }));

  app.post("/api/admin/product-import/jobs/:id/cancel", route(async (request) => {
    const actor = await requireActor(db, request);
    const job = await getJobById(db, readParam(request, "id"));
    assertTenantAccess(actor, job.tenantId);
    if (job.status !== "pending") throw new HttpError(409, "job_not_pending", "首期只支持取消 pending 任务");
    const rows = await db.update(productImportJobs).set({ status: "canceled", finishedAt: new Date(), updatedAt: new Date() })
      .where(eq(productImportJobs.id, job.id)).returning();
    return mapJob(requireRow(rows[0], "job_not_found", "导入任务不存在"));
  }));

  app.get("/api/admin/products", route(async (request) => {
    const actor = await requireActor(db, request);
    const query = parseQuery(productListQuerySchema, request.query);
    const tenantId = await resolveTenantScope(db, actor, query.tenantId, true);
    const conditions = [eq(products.tenantId, tenantId)];
    if (query.status !== undefined) conditions.push(eq(products.status, query.status));
    if (query.category !== undefined && query.category.trim().length > 0) conditions.push(eq(products.category, query.category.trim()));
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
  if (session === undefined || session.expiresAt.getTime() <= Date.now()) throw new HttpError(401, "unauthorized", "登录已过期");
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

async function resolveTenantScope(db: AppDatabase, actor: AdminActor, requestedTenantId: string | undefined, required: true): Promise<string> {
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
  await db.update(productImportSources).set({ lastJobId: job.id, updatedAt: new Date() }).where(eq(productImportSources.id, source.id));
  return job;
}

async function enqueue(queue: ProductImportJobQueue | undefined, jobId: string): Promise<void> {
  if (queue === undefined) throw new HttpError(503, "product_import_queue_unavailable", "商品导入队列未启动");
  await queue.enqueue(jobId);
}

async function getJobById(db: AppDatabase, id: string) {
  const rows = await db.select().from(productImportJobs).where(eq(productImportJobs.id, id)).limit(1);
  return requireRow(rows[0], "job_not_found", "导入任务不存在");
}

async function getProductById(db: AppDatabase, tenantId: string, id: string) {
  const rows = await db.select().from(products).where(and(eq(products.tenantId, tenantId), eq(products.id, id))).limit(1);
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
  return {
    id: row.id,
    tenantId: row.tenantId,
    kind: row.kind,
    name: row.name,
    url: row.url,
    config: row.config,
    status: row.status,
    lastJobId: row.lastJobId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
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

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
