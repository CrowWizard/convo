import bcrypt from "bcryptjs";
import { and, desc, eq, gte, ne, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Redis } from "ioredis";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { parse, stringify } from "yaml";
import { z } from "zod";
import type { AppDatabase } from "../../db/drizzle.js";
import {
  adminAccounts,
  adminSessions,
  conversationEvents,
  conversations,
  flowResults,
  globalToolDefinitions,
  tenantFlowVersions,
  tenantIntentVersions,
  tenantProviderConfigs,
  tenantApplications,
  tenantToolDefinitions,
  tenants,
  products
} from "../../db/schema/index.js";
import { flowDefinitionSchema, type FlowDefinition } from "../../flow/flow-types.js";
import { createRecommendedServiceFlows } from "../../flow/recommended-service-flow-factory.js";
import type { RuntimeService } from "../../runtime/runtime.service.js";
import { createBuiltInTools } from "../../tools/built-in-tools.js";

const SESSION_COOKIE = "convo_admin_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;

const loginInputSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1)
}).strict();

const accountCreateInputSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  role: z.enum(["platform_admin", "tenant_admin"]),
  tenantId: z.string().min(1).nullable().optional(),
  status: z.enum(["active", "disabled"]).default("active"),
  displayName: z.string().default("")
}).strict();

const accountUpdateInputSchema = z.object({
  role: z.enum(["platform_admin", "tenant_admin"]).optional(),
  tenantId: z.string().min(1).nullable().optional(),
  status: z.enum(["active", "disabled"]).optional(),
  displayName: z.string().optional()
}).strict();

const resetPasswordInputSchema = z.object({ password: z.string().min(8) }).strict();
const changePasswordInputSchema = z.object({ oldPassword: z.string().min(1), newPassword: z.string().min(8) }).strict();

const tenantSaveInputSchema = z.object({
  name: z.string().min(1),
  slug: z.string().min(1),
  status: z.enum(["active", "paused", "disabled"]),
  envJson: z.record(z.string()),
  flowOverrides: z.array(z.object({ flowName: z.string().min(1), version: z.number().int().positive() })),
  adapterBinding: z.enum(["rule", "intento"]).nullable(),
  llmProviderId: z.string().nullable(),
  knowledgeProviderId: z.string().nullable()
}).strict();

const flowCreateInputSchema = z.object({ name: z.string().min(1), yaml: z.string().min(1) }).strict();
const emptyBodySchema = z.object({}).strict();
const flowSaveInputSchema = z.object({ yaml: z.string().min(1) }).strict();
const flowValidateInputSchema = z.object({ yaml: z.string().min(1) }).strict();
const flowRevertInputSchema = z.object({ version: z.number().int().positive() }).strict();

const intentRuleSchema = z.object({
  id: z.string().min(1),
  intent: z.string().min(1),
  adapter: z.enum(["rule", "intento"]),
  examples: z.array(z.string()).default([]),
  replyHint: z.string().optional()
});

const intentRoutingSchema = z.object({
  tenantId: z.string().min(1),
  defaultAdapter: z.enum(["rule", "intento"]),
  intento: z.object({
    model: z.string(),
    baseURL: z.string().optional(),
    apiKey: z.string().optional(),
    hasApiKey: z.boolean().optional(),
    clearApiKey: z.boolean().optional(),
    projectDescription: z.string().default(""),
    maxAttempts: z.number().optional()
  }),
  rules: z.array(intentRuleSchema)
}).strict();

const intentRecognizeInputSchema = z.object({
  text: z.string().min(1),
  adapter: z.enum(["rule", "intento"]).optional()
}).strict();

const providerConfigInputSchema = z.object({
  tenantId: z.string().min(1),
  endpoint: z.string().min(1),
  model: z.string().min(1).optional(),
  apiKey: z.string().optional(),
  hasApiKey: z.boolean().optional(),
  clearApiKey: z.boolean().optional(),
  topK: z.number().int().positive().optional(),
  timeoutMs: z.number().int().positive(),
  temperature: z.number().optional(),
  extra: z.record(z.unknown()).default({})
}).strict();

const llmTestInputSchema = z.object({ text: z.string().min(1), slots: z.array(z.string()) }).strict();
const knowledgeTestInputSchema = z.object({ query: z.string().min(1) }).strict();
const tenantBusinessContextInputSchema = z.object({ businessContext: z.string().max(8_000).default("") }).strict();
const tenantDialogueSettingsInputSchema = z.object({
  greetingReply: z.string().min(1).max(2_000),
  identityReplyTemplate: z.string().min(1).max(500),
  askCustomerLastNamePrompt: z.string().max(500),
  customerTitleSuffix: z.string().min(1).max(10),
  collectCustomerLastName: z.boolean()
}).strict();
const tenantTestMessageInputSchema = z.object({
  message: z.string().min(1).max(2_000),
  sessionId: z.string().min(1).optional()
}).strict();
const tenantApplicationCreateInputSchema = z.object({ name: z.string().min(1).max(100) }).strict();

const toolCreateInputSchema = z.object({
  name: z.string().min(1),
  description: z.string().default(""),
  inputSchema: z.record(z.unknown())
}).strict();
const toolTestInputSchema = z.object({ input: z.record(z.unknown()) }).strict();

type AdminRoutesOptions = {
  db: AppDatabase;
  redisUrl: string;
  runtime?: RuntimeService;
};

type AdminRole = "platform_admin" | "tenant_admin";
type AdminStatus = "active" | "disabled";

type AdminActor = {
  id: string;
  email: string;
  displayName: string;
  role: AdminRole;
  tenantId: string | null;
  status: AdminStatus;
  sessionHash: string;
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

export async function registerAdminRoutes(app: FastifyInstance, options: AdminRoutesOptions): Promise<void> {
  const { db, redisUrl, runtime } = options;

  app.post("/api/admin/auth/login", route(async (request, reply) => {
    assertJsonRequest(request);
    const input = parseBody(loginInputSchema, request.body);
    const email = input.email.trim().toLowerCase();
    const rows = await db.select().from(adminAccounts).where(eq(adminAccounts.email, email)).limit(1);
    const account = rows[0];

    if (account === undefined || account.status !== "active") {
      throw new HttpError(401, "invalid_credentials", "邮箱或密码不正确");
    }

    const passwordOk = await bcrypt.compare(input.password, account.passwordHash);
    if (!passwordOk) {
      throw new HttpError(401, "invalid_credentials", "邮箱或密码不正确");
    }

    const sessionToken = randomBytes(32).toString("base64url");
    const sessionHash = hashToken(sessionToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    await db.insert(adminSessions).values({
      id: sessionHash,
      accountId: account.id,
      expiresAt,
      userAgent: request.headers["user-agent"] ?? null,
      ipHash: hashToken(request.ip)
    });
    await db.update(adminAccounts).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(adminAccounts.id, account.id));

    setSessionCookie(reply, sessionToken, expiresAt);

    const actor = mapActor(account, sessionHash);
    return buildAuthMe(db, actor);
  }));

  app.post("/api/admin/auth/logout", route(async (request, reply) => {
    const sessionToken = readSessionCookie(request);
    if (sessionToken !== undefined) {
      await db.delete(adminSessions).where(eq(adminSessions.id, hashToken(sessionToken)));
    }
    clearSessionCookie(reply);
    return { ok: true };
  }));

  app.get("/api/admin/auth/me", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    return buildAuthMe(db, actor);
  }));

  app.get("/api/admin/health", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    return checkHealth(db, redisUrl);
  }));

  app.get("/api/admin/overview", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), false);
    const since = new Date(Date.now() - 1000 * 60 * 60 * 24);
    const health = actor.role === "platform_admin" ? await checkHealth(db, redisUrl) : null;
    const conversations24h = await countConversations(db, tenantId, since);
    const completedFlows24h = await countFlowResults(db, tenantId, since, "completed");
    const failedFlows24h = await countFlowResults(db, tenantId, since, "failed");
    const recentEvents = await listRecentEvents(db, tenantId);

    return {
      health,
      metrics: { conversations24h, completedFlows24h, failedFlows24h, avgLatencyMs: 0 },
      recentEvents
    };
  }));

  app.get("/api/admin/accounts", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;

    if (actor.role === "tenant_admin") {
      return [serializeAccount(actor)];
    }

    const queryTenantId = readQueryTenantId(request);
    const rows = queryTenantId === undefined
      ? await db.select().from(adminAccounts).orderBy(desc(adminAccounts.createdAt))
      : await db.select().from(adminAccounts).where(eq(adminAccounts.tenantId, queryTenantId)).orderBy(desc(adminAccounts.createdAt));
    return rows.map(serializeAccount);
  }));

  app.post("/api/admin/accounts", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    assertJsonRequest(request);

    const input = parseBody(accountCreateInputSchema, request.body);
    validateAccountRoleTenant(input.role, input.tenantId ?? null);
    if (input.tenantId !== undefined && input.tenantId !== null) await assertTenantExists(db, input.tenantId);
    if (input.role === "tenant_admin" && input.tenantId !== undefined && input.tenantId !== null) {
      await assertSingleTenantAdmin(db, input.tenantId);
    }

    const passwordHash = await bcrypt.hash(input.password, 12);
    const rows = await db.insert(adminAccounts).values({
      email: input.email.trim().toLowerCase(),
      passwordHash,
      role: input.role,
      tenantId: input.tenantId ?? null,
      status: input.status,
      displayName: input.displayName
    }).returning();
    reply.status(201);
    return serializeAccount(requireRow(rows[0], "account_not_found", "账号不存在"));
  }));

  app.put("/api/admin/accounts/:id", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const id = readParam(request, "id");
    const input = parseBody(accountUpdateInputSchema, request.body);

    if (actor.role === "tenant_admin" && actor.id !== id) {
      throw new HttpError(403, "forbidden", "没有权限修改该账号");
    }

    if (actor.role === "tenant_admin") {
      const rows = await db.update(adminAccounts)
        .set({ displayName: input.displayName ?? actor.displayName, updatedAt: new Date() })
        .where(eq(adminAccounts.id, actor.id))
        .returning();
      return serializeAccount(requireRow(rows[0], "account_not_found", "账号不存在"));
    }

    const nextRole = input.role;
    const nextTenantId = input.tenantId;
    if (nextRole !== undefined) validateAccountRoleTenant(nextRole, nextTenantId ?? null);
    if (nextTenantId !== undefined && nextTenantId !== null) await assertTenantExists(db, nextTenantId);

    const rows = await db.update(adminAccounts).set({ ...input, updatedAt: new Date() }).where(eq(adminAccounts.id, id)).returning();
    return serializeAccount(requireRow(rows[0], "account_not_found", "账号不存在"));
  }));

  app.post("/api/admin/accounts/:id/reset-password", route(async (request) => {
    const actor = await requireActor(db, request);
    assertPlatformAdmin(actor);
    assertJsonRequest(request);
    const id = readParam(request, "id");
    const input = parseBody(resetPasswordInputSchema, request.body);
    const passwordHash = await bcrypt.hash(input.password, 12);
    await db.update(adminAccounts).set({ passwordHash, updatedAt: new Date() }).where(eq(adminAccounts.id, id));
    await db.delete(adminSessions).where(eq(adminSessions.accountId, id));
    return { ok: true };
  }));

  app.put("/api/admin/me/password", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const input = parseBody(changePasswordInputSchema, request.body);
    const rows = await db.select().from(adminAccounts).where(eq(adminAccounts.id, actor.id)).limit(1);
    const account = requireRow(rows[0], "account_not_found", "账号不存在");
    const oldPasswordOk = await bcrypt.compare(input.oldPassword, account.passwordHash);
    if (!oldPasswordOk) throw new HttpError(400, "invalid_old_password", "旧密码不正确");
    const passwordHash = await bcrypt.hash(input.newPassword, 12);
    await db.update(adminAccounts).set({ passwordHash, updatedAt: new Date() }).where(eq(adminAccounts.id, actor.id));
    await db.delete(adminSessions).where(eq(adminSessions.accountId, actor.id));
    return { ok: true };
  }));

  app.get("/api/admin/tenants", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    const rows = await db.select().from(tenants).orderBy(desc(tenants.createdAt));
    return Promise.all(rows.map((row) => mapTenantSummary(db, row)));
  }));

  app.get("/api/admin/tenants/:id", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    const id = readParam(request, "id");
    const rows = await db.select().from(tenants).where(eq(tenants.id, id)).limit(1);
    return mapTenantDetail(requireRow(rows[0], "tenant_not_found", "租户不存在"));
  }));

  app.post("/api/admin/tenants", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    assertJsonRequest(request);
    const input = parseBody(tenantSaveInputSchema, request.body);
    const id = input.slug;
    const rows = await db.insert(tenants).values({
      id,
      name: input.name,
      status: input.status,
      settings: tenantSettingsFromInput(input)
    }).returning();
    reply.status(201);
    return mapTenantDetail(rows[0]);
  }));

  app.put("/api/admin/tenants/:id", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    assertJsonRequest(request);
    const id = readParam(request, "id");
    const input = parseBody(tenantSaveInputSchema, request.body);
    const existing = requireRow((await db.select().from(tenants).where(eq(tenants.id, id)).limit(1))[0], "tenant_not_found", "租户不存在");
    const update = {
      name: input.name,
      status: input.status,
      settings: { ...toRecord(existing.settings), ...tenantSettingsFromInput(input) },
      updatedAt: new Date()
    };
    const rows = await db.update(tenants).set(update).where(eq(tenants.id, id)).returning();
    return mapTenantDetail(requireRow(rows[0], "tenant_not_found", "租户不存在"));
  }));

  app.get("/api/admin/tenant-context", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const rows = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    const tenant = requireRow(rows[0], "tenant_not_found", "租户不存在");
    return mapTenantBusinessContext(tenant);
  }));

  app.put("/api/admin/tenant-context", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const input = parseBody(tenantBusinessContextInputSchema, request.body);
    await updateTenantSettings(db, tenantId, { businessContext: (input.businessContext ?? "").trim() });
    const rows = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    return mapTenantBusinessContext(requireRow(rows[0], "tenant_not_found", "租户不存在"));
  }));

  app.get("/api/admin/tenant-test/settings", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    await ensureDefaultGreetingFlow(db, tenantId, false);
    const rows = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    return mapTenantDialogueSettings(requireRow(rows[0], "tenant_not_found", "租户不存在"));
  }));

  app.put("/api/admin/tenant-test/settings", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const input = parseBody(tenantDialogueSettingsInputSchema, request.body);
    await updateTenantSettings(db, tenantId, input);
    await upsertPublishedGreetingFlow(db, tenantId, input.greetingReply);
    const rows = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    return mapTenantDialogueSettings(requireRow(rows[0], "tenant_not_found", "租户不存在"));
  }));

  app.post("/api/admin/tenant-test/messages", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const input = parseBody(tenantTestMessageInputSchema, request.body);
    if (runtime === undefined) throw new HttpError(503, "runtime_unavailable", "运行时服务不可用");
    const sessionId = input.sessionId ?? `admin-test:${actor.id}:${randomUUID()}`;
    const startedAt = Date.now();
    const result = await runtime.handleMessage({
      tenantId,
      channel: "admin-test",
      userId: `admin-test:${actor.id}`,
      sessionId,
      message: input.message,
      metadata: { isTest: true, source: "admin", accountId: actor.id }
    });

    return {
      ok: true,
      tenantId,
      sessionId,
      reply: result.reply,
      state: result.state,
      latencyMs: Date.now() - startedAt
    };
  }));

  app.get("/api/admin/tenant-test/conversations", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const rows = await db.select().from(conversations).where(and(
      eq(conversations.tenantId, tenantId),
      eq(conversations.channel, "admin-test")
    )).orderBy(desc(conversations.updatedAt)).limit(20);

    return rows.map((row) => ({
      id: row.id,
      tenantId: row.tenantId,
      userId: row.userId,
      status: "test",
      flowName: null,
      intent: null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString()
    }));
  }));

  app.delete("/api/admin/tenant-test/conversations/:conversationId", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const conversationId = readParam(request, "conversationId");
    const rows = await db.select().from(conversations).where(and(
      eq(conversations.id, conversationId),
      eq(conversations.tenantId, tenantId),
      eq(conversations.channel, "admin-test")
    )).limit(1);
    requireRow(rows[0], "conversation_not_found", "测试记录不存在");

    await db.delete(flowResults).where(eq(flowResults.conversationId, conversationId));
    await db.delete(conversationEvents).where(eq(conversationEvents.conversationId, conversationId));
    await db.delete(conversations).where(eq(conversations.id, conversationId));

    return { ok: true };
  }));

  app.post("/api/admin/tenants/:id/test", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    const id = readParam(request, "id");
    await assertTenantExists(db, id);
    return {
      ok: true,
      steps: [
        { name: "tenant", ok: true, latencyMs: 0, detail: "租户存在" },
        { name: "dry-run", ok: true, latencyMs: 0, detail: "首期仅执行无副作用检查" }
      ]
    };
  }));

  app.get("/api/admin/flows", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), false);
    const rows = tenantId === undefined
      ? await db.select().from(tenantFlowVersions).orderBy(desc(tenantFlowVersions.updatedAt))
      : await db.select().from(tenantFlowVersions).where(eq(tenantFlowVersions.tenantId, tenantId)).orderBy(desc(tenantFlowVersions.updatedAt));
    return summarizeFlows(rows);
  }));

  app.post("/api/admin/flows/recommended-service-drafts", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    parseBody(emptyBodySchema, request.body);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const tenantRows = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    const tenant = requireRow(tenantRows[0], "tenant_not_found", "租户不存在");
    const productRows = await db.select({
      category: products.category,
      attributes: products.attributes
    }).from(products).where(and(eq(products.tenantId, tenantId), eq(products.status, "active")));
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
      businessContext: toRecord(tenant.settings).businessContext,
      products: serviceProducts
    });
    const created: string[] = [];
    const skipped: string[] = [];

    for (const definition of generated.flows) {
      const version = await nextFlowVersion(db, tenantId, definition.name);
      await db.insert(tenantFlowVersions).values({
        tenantId,
        flowName: definition.name,
        version,
        status: "draft",
        definition
      }).onConflictDoNothing({ target: [tenantFlowVersions.tenantId, tenantFlowVersions.flowName, tenantFlowVersions.version] });
      created.push(`${definition.name}@v${version}`);
    }

    reply.status(201);
    return { created, skipped, source: generated.source, warnings: generated.warnings };
  }));

  app.post("/api/admin/flows", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const input = parseBody(flowCreateInputSchema, request.body);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const validation = validateFlowYaml(input.yaml);
    if (!validation.ok) throw new HttpError(400, "invalid_flow_yaml", "Flow YAML 校验失败", validation.errors);
    if (validation.definition.name !== input.name) throw new HttpError(400, "flow_name_mismatch", "YAML name 必须与请求 name 一致");
    const version = await nextFlowVersion(db, tenantId, input.name);
    const rows = await db.insert(tenantFlowVersions).values({
      tenantId,
      flowName: input.name,
      version,
      status: "draft",
      definition: validation.definition
    }).returning();
    reply.status(201);
    return getFlowDetail(db, tenantId, rows[0]?.flowName ?? input.name);
  }));

  app.get("/api/admin/flows/:id", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const ref = parseFlowId(readParam(request, "id"));
    assertTenantAccess(actor, ref.tenantId);
    return getFlowDetail(db, ref.tenantId, ref.flowName);
  }));

  app.put("/api/admin/flows/:id", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const ref = parseFlowId(readParam(request, "id"));
    assertTenantAccess(actor, ref.tenantId);
    const input = parseBody(flowSaveInputSchema, request.body);
    const validation = validateFlowYaml(input.yaml);
    if (!validation.ok) throw new HttpError(400, "invalid_flow_yaml", "Flow YAML 校验失败", validation.errors);
    if (validation.definition.name !== ref.flowName) throw new HttpError(400, "flow_name_mismatch", "YAML name 必须与 Flow 名称一致");
    const draftRows = await db.select().from(tenantFlowVersions).where(and(
      eq(tenantFlowVersions.tenantId, ref.tenantId),
      eq(tenantFlowVersions.flowName, ref.flowName),
      eq(tenantFlowVersions.status, "draft")
    )).orderBy(desc(tenantFlowVersions.version)).limit(1);
    const draft = draftRows[0];
    if (draft === undefined) {
      await db.insert(tenantFlowVersions).values({
        tenantId: ref.tenantId,
        flowName: ref.flowName,
        version: await nextFlowVersion(db, ref.tenantId, ref.flowName),
        status: "draft",
        definition: validation.definition
      });
    } else {
      await db.update(tenantFlowVersions).set({ definition: validation.definition, updatedAt: new Date() }).where(and(
        eq(tenantFlowVersions.tenantId, ref.tenantId),
        eq(tenantFlowVersions.flowName, ref.flowName),
        eq(tenantFlowVersions.version, draft.version)
      ));
    }
    return getFlowDetail(db, ref.tenantId, ref.flowName);
  }));

  app.post("/api/admin/flows/:id/validate", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const ref = parseFlowId(readParam(request, "id"));
    assertTenantAccess(actor, ref.tenantId);
    const input = parseBody(flowValidateInputSchema, request.body);
    return stripDefinition(validateFlowYaml(input.yaml));
  }));

  app.post("/api/admin/flows/:id/publish", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const ref = parseFlowId(readParam(request, "id"));
    assertTenantAccess(actor, ref.tenantId);
    const drafts = await db.select().from(tenantFlowVersions).where(and(
      eq(tenantFlowVersions.tenantId, ref.tenantId),
      eq(tenantFlowVersions.flowName, ref.flowName),
      eq(tenantFlowVersions.status, "draft")
    )).orderBy(desc(tenantFlowVersions.version)).limit(1);
    const draft = requireRow(drafts[0], "draft_not_found", "没有可发布草稿");
    await db.update(tenantFlowVersions).set({ status: "published", publishedAt: new Date(), updatedAt: new Date() }).where(and(
      eq(tenantFlowVersions.tenantId, ref.tenantId),
      eq(tenantFlowVersions.flowName, ref.flowName),
      eq(tenantFlowVersions.version, draft.version)
    ));
    return getFlowDetail(db, ref.tenantId, ref.flowName);
  }));

  app.post("/api/admin/flows/:id/revert", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const ref = parseFlowId(readParam(request, "id"));
    assertTenantAccess(actor, ref.tenantId);
    const input = parseBody(flowRevertInputSchema, request.body);
    const rows = await db.select().from(tenantFlowVersions).where(and(
      eq(tenantFlowVersions.tenantId, ref.tenantId),
      eq(tenantFlowVersions.flowName, ref.flowName),
      eq(tenantFlowVersions.version, input.version)
    )).limit(1);
    const source = requireRow(rows[0], "flow_version_not_found", "指定版本不存在");
    await db.insert(tenantFlowVersions).values({
      tenantId: ref.tenantId,
      flowName: ref.flowName,
      version: await nextFlowVersion(db, ref.tenantId, ref.flowName),
      status: "draft",
      definition: source.definition
    });
    return getFlowDetail(db, ref.tenantId, ref.flowName);
  }));

  app.get("/api/admin/intents/routing", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    return getIntentRouting(db, tenantId);
  }));

  app.put("/api/admin/intents/routing", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const input = parseBody(intentRoutingSchema, request.body);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request) ?? input.tenantId, true);
    const previousRouting = await getIntentRouting(db, tenantId);
    const nextIntentCodes = new Set(input.rules.map((rule) => rule.intent));
    const removedIntentCodes = previousRouting.rules
      .map((rule) => rule.intent)
      .filter((intent) => !nextIntentCodes.has(intent));
    const version = await nextIntentVersion(db, tenantId);
    await db.insert(tenantIntentVersions).values({
      tenantId,
      version,
      status: "published",
      projectDescription: input.intento.projectDescription,
      intents: input.rules.map((rule) => {
        const examples = rule.examples ?? [];
        return {
          intentCode: rule.intent,
          name: rule.intent,
          description: rule.replyHint ?? "",
          keywords: examples,
          examples,
          dataAttributes: []
        };
      }),
      publishedAt: new Date()
    });
    await stopPublishedFlowsForIntents(db, tenantId, removedIntentCodes);
    await updateTenantSettings(db, tenantId, { adapterBinding: input.defaultAdapter });
    return getIntentRouting(db, tenantId);
  }));

  app.post("/api/admin/intents/recognize", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const start = Date.now();
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const input = parseBody(intentRecognizeInputSchema, request.body);
    const routing = await getIntentRouting(db, tenantId);
    const matched = routing.rules.find((rule) => rule.examples.some((example) => isIntentExampleMatch(input.text, example)));
    return matched === undefined
      ? { ok: false, error: "未命中规则", latencyMs: Date.now() - start }
      : { ok: true, intent: matched.intent, confidence: 0.8, data: {}, replyHint: matched.replyHint, latencyMs: Date.now() - start };
  }));

  app.get("/api/admin/tools", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    return listTools(db, tenantId);
  }));

  app.post("/api/admin/tools", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const input = parseBody(toolCreateInputSchema, request.body);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const rows = await db.insert(tenantToolDefinitions).values({
      tenantId,
      name: input.name,
      description: input.description,
      inputSchema: input.inputSchema
    }).onConflictDoUpdate({
      target: [tenantToolDefinitions.tenantId, tenantToolDefinitions.name],
      set: { description: input.description, inputSchema: input.inputSchema, status: "active", updatedAt: new Date() }
    }).returning();
    reply.status(201);
    return mapTenantTool(requireRow(rows[0], "tool_create_failed", "Tool 创建失败"));
  }));

  app.put("/api/admin/tools/:name", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const name = readParam(request, "name");
    const input = parseBody(toolCreateInputSchema, request.body);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    if (input.name !== name) throw new HttpError(400, "tool_name_mismatch", "Tool 名称不能在编辑时修改");
    const rows = await db.update(tenantToolDefinitions).set({
      description: input.description,
      inputSchema: input.inputSchema,
      status: "active",
      updatedAt: new Date()
    }).where(and(
      eq(tenantToolDefinitions.tenantId, tenantId),
      eq(tenantToolDefinitions.name, name)
    )).returning();
    return mapTenantTool(requireRow(rows[0], "tool_not_found", "Tool 不存在"));
  }));

  app.post("/api/admin/tools/:name/test", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    parseBody(toolTestInputSchema, request.body);
    const name = readParam(request, "name");
    return { ok: true, result: { tool: name, dryRun: true }, latencyMs: 0, dryRun: true };
  }));

  app.get("/api/admin/providers/llm", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    return getProviderConfig(db, tenantId, "llm");
  }));

  app.put("/api/admin/providers/llm", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    assertJsonRequest(request);
    const input = parseBody(providerConfigInputSchema.extend({ model: z.string().min(1) }), request.body);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request) ?? input.tenantId, true);
    return saveProviderConfig(db, tenantId, "llm", input);
  }));

  app.post("/api/admin/providers/llm/test", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    assertJsonRequest(request);
    await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    parseBody(llmTestInputSchema, request.body);
    return { ok: true, data: { dryRun: true }, latencyMs: 0 };
  }));

  app.get("/api/admin/providers/knowledge", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    return getProviderConfig(db, tenantId, "knowledge");
  }));

  app.put("/api/admin/providers/knowledge", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    assertJsonRequest(request);
    const input = parseBody(providerConfigInputSchema, request.body);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request) ?? input.tenantId, true);
    return saveProviderConfig(db, tenantId, "knowledge", input);
  }));

  app.post("/api/admin/providers/knowledge/test", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertPlatformAdmin(actor);
    assertJsonRequest(request);
    await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    parseBody(knowledgeTestInputSchema, request.body);
    return { ok: true, data: { dryRun: true }, latencyMs: 0 };
  }));

  app.get("/api/admin/applications", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const rows = await db.select().from(tenantApplications).where(eq(tenantApplications.tenantId, tenantId))
      .orderBy(desc(tenantApplications.createdAt));
    return rows.map(serializeTenantApplication);
  }));

  app.post("/api/admin/applications", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const input = parseBody(tenantApplicationCreateInputSchema, request.body);
    const key = `conv_${randomBytes(32).toString("base64url")}`;
    const now = new Date();
    const inserted = await db.insert(tenantApplications).values({
      tenantId,
      name: input.name.trim(),
      keyHash: hashToken(key),
      keyPrefix: key.slice(0, 13),
      createdAt: now,
      updatedAt: now
    }).returning();
    const application = requireRow(inserted[0], "application_create_failed", "应用创建失败");
    return { ...serializeTenantApplication(application), key };
  }));

  app.delete("/api/admin/applications/:applicationId", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const applicationId = readParam(request, "applicationId");
    const rows = await db.select().from(tenantApplications).where(and(
      eq(tenantApplications.id, applicationId),
      eq(tenantApplications.tenantId, tenantId)
    )).limit(1);
    const application = requireRow(rows[0], "application_not_found", "应用不存在");
    await db.delete(tenantApplications).where(eq(tenantApplications.id, application.id));
    return { ok: true };
  }));

  app.post("/api/admin/applications/:applicationId/revoke", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), true);
    const applicationId = readParam(request, "applicationId");
    const rows = await db.select().from(tenantApplications).where(and(
      eq(tenantApplications.id, applicationId),
      eq(tenantApplications.tenantId, tenantId)
    )).limit(1);
    const application = requireRow(rows[0], "application_not_found", "应用不存在");
    await db.update(tenantApplications).set({ active: false, updatedAt: new Date() })
      .where(eq(tenantApplications.id, application.id));
    return { ok: true };
  }));

  app.get("/api/admin/conversations", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request), false);
    const rows = tenantId === undefined
      ? await db.select().from(conversations).where(ne(conversations.channel, "admin-test")).orderBy(desc(conversations.updatedAt)).limit(50)
      : await db.select().from(conversations).where(and(
        eq(conversations.tenantId, tenantId),
        ne(conversations.channel, "admin-test")
      )).orderBy(desc(conversations.updatedAt)).limit(50);
    const result = [];
    for (const row of rows) {
      const latestFlow = await db.select().from(flowResults).where(eq(flowResults.conversationId, row.id)).orderBy(desc(flowResults.createdAt)).limit(1);
      result.push({
        id: row.id,
        tenantId: row.tenantId,
        userId: row.userId,
        status: latestFlow[0]?.status ?? "open",
        flowName: latestFlow[0]?.flowName ?? null,
        intent: latestFlow[0]?.intent ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString()
      });
    }
    return result;
  }));

  app.get("/api/admin/conversations/:conversationId/events", route(async (request, reply) => {
    const actor = await requireActor(db, request, reply);
    if (actor === undefined) return undefined;
    const conversationId = readParam(request, "conversationId");
    const convRows = await db.select().from(conversations).where(eq(conversations.id, conversationId)).limit(1);
    const conversation = requireRow(convRows[0], "conversation_not_found", "会话不存在");
    assertTenantAccess(actor, conversation.tenantId);
    const rows = await db.select().from(conversationEvents).where(eq(conversationEvents.conversationId, conversationId)).orderBy(desc(conversationEvents.createdAt));
    return rows.map((row) => ({
      id: row.id,
      conversationId: row.conversationId,
      kind: row.type,
      payload: row.payload,
      createdAt: row.createdAt.toISOString()
    }));
  }));
}

function route(handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const result = await handler(request, reply);
      if (reply.sent) return undefined;
      return result;
    } catch (error) {
      return sendError(reply, error);
    }
  };
}

function sendError(reply: FastifyReply, error: unknown) {
  if (reply.sent) return undefined;

  if (error instanceof HttpError) {
    return reply.status(error.statusCode).send({ code: error.code, message: error.message, details: error.details });
  }

  return reply.status(500).send({ code: "admin_internal_error", message: "Admin API 处理失败" });
}

async function requireActor(db: AppDatabase, request: FastifyRequest, _reply?: FastifyReply): Promise<AdminActor> {
  const token = readSessionCookie(request);
  if (token === undefined) {
    throw new HttpError(401, "unauthorized", "未登录");
  }

  const sessionHash = hashToken(token);
  const sessionRows = await db.select().from(adminSessions).where(eq(adminSessions.id, sessionHash)).limit(1);
  const session = sessionRows[0];
  if (session === undefined || session.expiresAt.getTime() <= Date.now()) {
    if (session !== undefined) await db.delete(adminSessions).where(eq(adminSessions.id, sessionHash));
    throw new HttpError(401, "unauthorized", "登录已过期");
  }

  const accountRows = await db.select().from(adminAccounts).where(eq(adminAccounts.id, session.accountId)).limit(1);
  const account = accountRows[0];
  if (account === undefined || account.status !== "active") {
    await db.delete(adminSessions).where(eq(adminSessions.id, sessionHash));
    throw new HttpError(401, "unauthorized", "登录已过期");
  }

  await db.update(adminSessions).set({ lastSeenAt: new Date() }).where(eq(adminSessions.id, sessionHash));
  return mapActor(account, sessionHash);
}

function mapActor(row: typeof adminAccounts.$inferSelect, sessionHash: string): AdminActor {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    role: row.role as AdminRole,
    tenantId: row.tenantId,
    status: row.status as AdminStatus,
    sessionHash
  };
}

function serializeTenantApplication(row: typeof tenantApplications.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.keyPrefix,
    active: row.active,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString()
  };
}

function serializeAccount(row: typeof adminAccounts.$inferSelect | AdminActor) {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    role: row.role,
    tenantId: row.tenantId,
    status: row.status
  };
}

async function buildAuthMe(db: AppDatabase, actor: AdminActor) {
  const tenantRows = actor.role === "tenant_admin"
    ? await db.select().from(tenants).where(eq(tenants.id, actor.tenantId ?? ""))
    : await db.select().from(tenants).orderBy(desc(tenants.createdAt));

  const tenantSummaries = await Promise.all(tenantRows.map((row) => mapTenantSummary(db, row)));
  return {
    account: serializeAccount(actor),
    tenants: tenantSummaries,
    defaultTenantId: actor.tenantId ?? tenantSummaries[0]?.id ?? null
  };
}

function assertJsonRequest(request: FastifyRequest): void {
  const contentType = request.headers["content-type"];
  if (typeof contentType !== "string" || !contentType.toLowerCase().includes("application/json")) {
    throw new HttpError(415, "unsupported_media_type", "写操作必须使用 application/json");
  }
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(400, "invalid_request", "请求参数不符合契约", parsed.error.format());
  }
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
  const value = query.tenantId;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readSessionCookie(request: FastifyRequest): string | undefined {
  const header = request.headers.cookie;
  if (typeof header !== "string") return undefined;
  const pairs = header.split(";").map((part) => part.trim());
  for (const pair of pairs) {
    const index = pair.indexOf("=");
    if (index <= 0) continue;
    if (pair.slice(0, index) === SESSION_COOKIE) return decodeURIComponent(pair.slice(index + 1));
  }
  return undefined;
}

function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  reply.header("Set-Cookie", `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Expires=${expiresAt.toUTCString()}${secure}`);
}

function clearSessionCookie(reply: FastifyReply): void {
  reply.header("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function checkHealth(db: AppDatabase, redisUrl: string) {
  const fastify = "ok" as const;
  const postgres = await pingPostgres(db);
  const redis = await pingRedis(redisUrl);
  const status = postgres === "ok" && redis === "ok" ? "ok" : "degraded";
  return { status, fastify, redis, postgres };
}

async function pingPostgres(db: AppDatabase): Promise<"ok" | "down"> {
  try {
    await db.execute(sql`select 1`);
    return "ok";
  } catch {
    return "down";
  }
}

async function pingRedis(redisUrl: string): Promise<"ok" | "down"> {
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 0, lazyConnect: true });
  try {
    await redis.connect();
    await redis.ping();
    return "ok";
  } catch {
    return "down";
  } finally {
    redis.disconnect();
  }
}

function assertPlatformAdmin(actor: AdminActor): void {
  if (actor.role !== "platform_admin") throw new HttpError(403, "forbidden", "需要平台管理员权限");
}

function assertTenantAccess(actor: AdminActor, tenantId: string): void {
  if (actor.role === "tenant_admin" && actor.tenantId !== tenantId) {
    throw new HttpError(403, "forbidden", "无权访问其他租户");
  }
}

async function resolveTenantScope(
  db: AppDatabase,
  actor: AdminActor,
  requestedTenantId: string | undefined,
  required: true
): Promise<string>;
async function resolveTenantScope(
  db: AppDatabase,
  actor: AdminActor,
  requestedTenantId: string | undefined,
  required: false
): Promise<string | undefined>;
async function resolveTenantScope(
  db: AppDatabase,
  actor: AdminActor,
  requestedTenantId: string | undefined,
  required: boolean
): Promise<string | undefined> {
  if (actor.role === "tenant_admin") {
    if (actor.tenantId === null) throw new HttpError(403, "invalid_actor", "租户管理员缺少租户绑定");
    return actor.tenantId;
  }

  if (requestedTenantId !== undefined) {
    await assertTenantExists(db, requestedTenantId);
    return requestedTenantId;
  }

  if (!required) return undefined;
  const rows = await db.select().from(tenants).orderBy(desc(tenants.createdAt)).limit(1);
  const row = rows[0];
  if (row === undefined) throw new HttpError(400, "tenant_required", "请先创建或选择租户");
  return row.id;
}

async function assertTenantExists(db: AppDatabase, tenantId: string): Promise<void> {
  const rows = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (rows[0] === undefined) throw new HttpError(404, "tenant_not_found", "租户不存在");
}

async function assertSingleTenantAdmin(db: AppDatabase, tenantId: string): Promise<void> {
  const rows = await db.select({ id: adminAccounts.id }).from(adminAccounts).where(and(
    eq(adminAccounts.tenantId, tenantId),
    eq(adminAccounts.role, "tenant_admin")
  )).limit(1);
  if (rows[0] !== undefined) {
    throw new HttpError(409, "tenant_admin_exists", "当前租户已存在登录账号，暂时只允许生成一个");
  }
}

function validateAccountRoleTenant(role: string, tenantId: string | null): void {
  if (role === "platform_admin" && tenantId !== null) throw new HttpError(400, "invalid_account_scope", "平台管理员不能绑定租户");
  if (role === "tenant_admin" && tenantId === null) throw new HttpError(400, "invalid_account_scope", "租户管理员必须绑定租户");
}

function requireRow<T>(row: T | undefined, code: string, message: string): T {
  if (row === undefined) throw new HttpError(404, code, message);
  return row;
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function mapTenantDetail(row: typeof tenants.$inferSelect | undefined) {
  const tenant = requireRow(row, "tenant_not_found", "租户不存在");
  const settings = toRecord(tenant.settings);
  return {
    id: tenant.id,
    name: tenant.name,
    slug: typeof settings.slug === "string" ? settings.slug : tenant.id,
    status: tenant.status as "active" | "paused" | "disabled",
    envJson: toStringRecord(settings.envJson),
    flowOverrides: Array.isArray(settings.flowOverrides) ? settings.flowOverrides : [],
    adapterBinding: settings.adapterBinding === "rule" || settings.adapterBinding === "intento" ? settings.adapterBinding : null,
    llmProviderId: typeof settings.llmProviderId === "string" ? settings.llmProviderId : null,
    knowledgeProviderId: typeof settings.knowledgeProviderId === "string" ? settings.knowledgeProviderId : null,
    createdAt: tenant.createdAt.toISOString(),
    updatedAt: tenant.updatedAt.toISOString()
  };
}

function mapTenantBusinessContext(row: typeof tenants.$inferSelect) {
  const settings = toRecord(row.settings);
  return {
    tenantId: row.id,
    businessContext: typeof settings.businessContext === "string" ? settings.businessContext : "",
    updatedAt: row.updatedAt.toISOString()
  };
}

function mapTenantDialogueSettings(row: typeof tenants.$inferSelect) {
  const settings = dialogueSettingsFromRecord(toRecord(row.settings));

  return {
    tenantId: row.id,
    ...settings,
    updatedAt: row.updatedAt.toISOString()
  };
}

export function dialogueSettingsFromRecord(settings: Record<string, unknown>) {
  return {
    greetingReply: stringSetting(settings.greetingReply, "您好，我是您的专属客服，很高兴为您服务。"),
    identityReplyTemplate: stringSetting(settings.identityReplyTemplate, "我是{{agentName}}"),
    askCustomerLastNamePrompt: stringSetting(settings.askCustomerLastNamePrompt, "顺便问下老板贵姓？"),
    customerTitleSuffix: stringSetting(settings.customerTitleSuffix, "总"),
    collectCustomerLastName: typeof settings.collectCustomerLastName === "boolean" ? settings.collectCustomerLastName : false
  };
}

function stringSetting(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

async function ensureDefaultGreetingFlow(db: AppDatabase, tenantId: string, overwrite: boolean): Promise<void> {
  const rows = await db.select().from(tenantFlowVersions).where(and(
    eq(tenantFlowVersions.tenantId, tenantId),
    eq(tenantFlowVersions.flowName, "greeting"),
    eq(tenantFlowVersions.status, "published")
  )).limit(1);

  if (rows[0] !== undefined && !overwrite) return;
  const tenantRows = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const tenant = requireRow(tenantRows[0], "tenant_not_found", "租户不存在");
  await upsertPublishedGreetingFlow(db, tenantId, dialogueSettingsFromRecord(toRecord(tenant.settings)).greetingReply);
}

async function upsertPublishedGreetingFlow(db: AppDatabase, tenantId: string, greetingReply: string): Promise<void> {
  const definition = createGreetingFlowDefinition(greetingReply);
  await db.insert(tenantFlowVersions).values({
    tenantId,
    flowName: "greeting",
    version: await nextFlowVersion(db, tenantId, "greeting"),
    status: "published",
    definition,
    publishedAt: new Date()
  });
}

function createGreetingFlowDefinition(greetingReply: string): FlowDefinition {
  return {
    name: "greeting",
    intent: "greeting",
    initial_state: "done",
    states: {
      done: { prompt: greetingReply, terminal: true }
    }
  };
}

async function mapTenantSummary(db: AppDatabase, row: typeof tenants.$inferSelect) {
  const settings = toRecord(row.settings);
  const flowRows = await db.select({ flowName: tenantFlowVersions.flowName }).from(tenantFlowVersions).where(and(
    eq(tenantFlowVersions.tenantId, row.id),
    eq(tenantFlowVersions.status, "published")
  ));
  return {
    id: row.id,
    name: row.name,
    slug: typeof settings.slug === "string" ? settings.slug : row.id,
    status: row.status as "active" | "paused" | "disabled",
    flowsBound: new Set(flowRows.map((flow) => flow.flowName)).size,
    createdAt: row.createdAt.toISOString()
  };
}

function toStringRecord(value: unknown): Record<string, string> {
  const record = toRecord(value);
  return Object.fromEntries(Object.entries(record).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

function tenantSettingsFromInput(input: z.infer<typeof tenantSaveInputSchema>): Record<string, unknown> {
  return {
    slug: input.slug,
    envJson: input.envJson,
    flowOverrides: input.flowOverrides,
    adapterBinding: input.adapterBinding ?? "intento",
    llmProviderId: input.llmProviderId,
    knowledgeProviderId: input.knowledgeProviderId
  };
}

async function updateTenantSettings(db: AppDatabase, tenantId: string, patch: Record<string, unknown>): Promise<void> {
  const rows = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const tenant = requireRow(rows[0], "tenant_not_found", "租户不存在");
  await db.update(tenants).set({ settings: { ...toRecord(tenant.settings), ...patch }, updatedAt: new Date() }).where(eq(tenants.id, tenantId));
}

function parseFlowId(id: string): { tenantId: string; flowName: string } {
  const index = id.indexOf(":");
  if (index <= 0 || index === id.length - 1) throw new HttpError(400, "invalid_flow_id", "Flow ID 无效");
  return { tenantId: id.slice(0, index), flowName: id.slice(index + 1) };
}

function flowId(tenantId: string, flowName: string): string {
  return `${tenantId}:${flowName}`;
}

function validateFlowYaml(yaml: string): { ok: true; errors: []; definition: FlowDefinition } | { ok: false; errors: Array<{ message: string; path?: string }> } {
  try {
    const parsed = parse(yaml);
    const definition = flowDefinitionSchema.parse(parsed);
    const missing = collectMissingFlowRefs(definition);
    if (missing.length > 0) return { ok: false, errors: missing.map((path) => ({ message: "引用了不存在的 state", path })) };
    return { ok: true, errors: [], definition };
  } catch (error) {
    return { ok: false, errors: [{ message: error instanceof Error ? error.message : "YAML 无效" }] };
  }
}

function stripDefinition(result: ReturnType<typeof validateFlowYaml>) {
  return result.ok ? { ok: true, errors: [] } : result;
}

function collectMissingFlowRefs(definition: FlowDefinition): string[] {
  const stateNames = new Set(Object.keys(definition.states));
  const missing: string[] = [];
  if (!stateNames.has(definition.initial_state)) missing.push("initial_state");

  for (const [stateName, state] of Object.entries(definition.states)) {
    if (state.next !== undefined && !stateNames.has(state.next)) missing.push(`states.${stateName}.next`);
    for (const [label, target] of Object.entries(state.transitions ?? {})) {
      if (!stateNames.has(target)) missing.push(`states.${stateName}.transitions.${label}`);
    }
  }

  return missing;
}

async function nextFlowVersion(db: AppDatabase, tenantId: string, flowName: string): Promise<number> {
  const rows = await db.select().from(tenantFlowVersions).where(and(
    eq(tenantFlowVersions.tenantId, tenantId),
    eq(tenantFlowVersions.flowName, flowName)
  )).orderBy(desc(tenantFlowVersions.version)).limit(1);
  return (rows[0]?.version ?? 0) + 1;
}

function summarizeFlows(rows: Array<typeof tenantFlowVersions.$inferSelect>) {
  const grouped = new Map<string, Array<typeof tenantFlowVersions.$inferSelect>>();
  for (const row of rows) {
    const key = flowId(row.tenantId, row.flowName);
    grouped.set(key, [...(grouped.get(key) ?? []), row]);
  }

  return [...grouped.entries()].map(([id, group]) => {
    const published = group.filter((row) => row.status === "published").sort((a, b) => b.version - a.version)[0];
    const draft = group.filter((row) => row.status === "draft").sort((a, b) => b.version - a.version)[0];
    const latest = group.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
    return {
      id,
      tenantId: latest?.tenantId ?? id.split(":")[0] ?? "",
      name: latest?.flowName ?? id,
      currentPublishedVersion: published?.version ?? null,
      hasDraft: draft !== undefined,
      draftVersion: draft?.version ?? null,
      updatedAt: (latest?.updatedAt ?? new Date(0)).toISOString()
    };
  });
}

async function getFlowDetail(db: AppDatabase, tenantId: string, flowName: string) {
  const rows = await db.select().from(tenantFlowVersions).where(and(
    eq(tenantFlowVersions.tenantId, tenantId),
    eq(tenantFlowVersions.flowName, flowName)
  )).orderBy(desc(tenantFlowVersions.version));
  if (rows.length === 0) throw new HttpError(404, "flow_not_found", "Flow 不存在");
  const published = rows.filter((row) => row.status === "published").sort((a, b) => b.version - a.version)[0];
  const draft = rows.filter((row) => row.status === "draft").sort((a, b) => b.version - a.version)[0];
  return {
    id: flowId(tenantId, flowName),
    tenantId,
    name: flowName,
    currentPublishedVersion: published?.version ?? null,
    draft: draft === undefined ? null : mapFlowVersion(draft),
    published: published === undefined ? null : mapFlowVersion(published),
    history: rows.map(mapFlowVersion)
  };
}

function mapFlowVersion(row: typeof tenantFlowVersions.$inferSelect) {
  const yaml = stringify(row.definition);
  return {
    id: `${flowId(row.tenantId, row.flowName)}:v${row.version}`,
    flowDefinitionId: flowId(row.tenantId, row.flowName),
    version: row.version,
    yaml,
    status: row.status === "published" ? "published" as const : "draft" as const,
    checksum: hashToken(yaml),
    createdAt: row.createdAt.toISOString()
  };
}

async function nextIntentVersion(db: AppDatabase, tenantId: string): Promise<number> {
  const rows = await db.select().from(tenantIntentVersions).where(eq(tenantIntentVersions.tenantId, tenantId)).orderBy(desc(tenantIntentVersions.version)).limit(1);
  return (rows[0]?.version ?? 0) + 1;
}

async function getIntentRouting(db: AppDatabase, tenantId: string) {
  const tenantRows = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const tenant = requireRow(tenantRows[0], "tenant_not_found", "租户不存在");
  const rows = await db.select().from(tenantIntentVersions).where(eq(tenantIntentVersions.tenantId, tenantId)).orderBy(desc(tenantIntentVersions.version)).limit(1);
  const latest = rows[0];
  const settings = toRecord(tenant.settings);
  return {
    tenantId,
    defaultAdapter: settings.adapterBinding === "rule" ? "rule" as const : "intento" as const,
    intento: {
      model: typeof settings.intentoModel === "string" ? settings.intentoModel : "",
      baseURL: typeof settings.intentoBaseURL === "string" ? settings.intentoBaseURL : undefined,
      hasApiKey: typeof settings.intentoApiKey === "string" && settings.intentoApiKey.length > 0,
      projectDescription: latest?.projectDescription ?? "",
      maxAttempts: typeof settings.intentoMaxAttempts === "number" ? settings.intentoMaxAttempts : undefined
    },
    rules: (latest?.intents ?? []).map((intent) => ({
      id: intent.intentCode,
      intent: intent.intentCode,
      adapter: settings.adapterBinding === "rule" ? "rule" as const : "intento" as const,
      examples: intent.examples,
      replyHint: intent.description || undefined
    }))
  };
}

async function stopPublishedFlowsForIntents(
  db: AppDatabase,
  tenantId: string,
  intentCodes: string[]
): Promise<void> {
  if (intentCodes.length === 0) return;
  const intentSet = new Set(intentCodes);
  const rows = await db.select().from(tenantFlowVersions).where(and(
    eq(tenantFlowVersions.tenantId, tenantId),
    eq(tenantFlowVersions.status, "published")
  ));
  const affected = rows.filter((row) => intentSet.has(row.definition.intent));

  for (const row of affected) {
    await db.update(tenantFlowVersions).set({
      status: "draft",
      publishedAt: null,
      updatedAt: new Date()
    }).where(and(
      eq(tenantFlowVersions.tenantId, row.tenantId),
      eq(tenantFlowVersions.flowName, row.flowName),
      eq(tenantFlowVersions.version, row.version)
    ));
  }
}

function isIntentExampleMatch(input: string, example: string): boolean {
  const text = normalizeIntentText(input);
  const sample = normalizeIntentText(example);
  if (text.length === 0 || sample.length === 0) return false;
  if (text.includes(sample) || sample.includes(text)) return true;
  if (hasSharedIntentKeywords(text, sample)) return true;
  return longestCommonSubstringLength(text, sample) >= 4;
}

function normalizeIntentText(value: string): string {
  return value.toLowerCase().replace(/[\s，。！？!?、,.]/g, "").trim();
}

function longestCommonSubstringLength(left: string, right: string): number {
  let best = 0;
  const previous = new Array(right.length + 1).fill(0) as number[];
  const current = new Array(right.length + 1).fill(0) as number[];

  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      const length = left.charAt(i - 1) === right.charAt(j - 1) ? (previous[j - 1] ?? 0) + 1 : 0;
      current[j] = length;
      if (length > best) best = length;
    }
    previous.splice(0, previous.length, ...current);
    current.fill(0);
  }

  return best;
}

function hasSharedIntentKeywords(input: string, example: string): boolean {
  const groups = [
    ["上门", "到店", "到家", "预约", "安排", "能来", "可以来"],
    ["收费", "价格", "多少钱", "报价", "费用", "怎么收"],
    ["服务", "项目", "做什么", "有什么", "哪些"],
    ["除虫", "杀虫", "灭鼠", "蟑螂", "蚊", "蝇", "虫害", "病虫"]
  ];

  return groups.some((group) => group.some((keyword) => input.includes(keyword)) &&
    group.some((keyword) => example.includes(keyword)));
}

async function listTools(db: AppDatabase, tenantId: string) {
  const tenantRows = await db.select().from(tenantToolDefinitions).where(and(
    eq(tenantToolDefinitions.tenantId, tenantId),
    eq(tenantToolDefinitions.status, "active")
  )).orderBy(desc(tenantToolDefinitions.updatedAt));
  return [...builtInToolDefinitions(tenantId), ...tenantRows.map(mapTenantTool)];
}

function builtInToolDefinitions(tenantId: string) {
  return [
    {
      id: "built-in:listActiveProducts",
      tenantId,
      name: "listActiveProducts",
      description: "列出当前租户最多 2 个推荐商品，并返回商品总数和是否还有更多商品。",
      builtIn: true,
      scope: "global" as const,
      inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 2 }, category: { type: "string" } } },
      createdAt: new Date(0).toISOString()
    },
    {
      id: "built-in:searchProducts",
      tenantId,
      name: "searchProducts",
      description: "根据关键词搜索当前租户商品。",
      builtIn: true,
      scope: "global" as const,
      inputSchema: { type: "object", properties: { query: { type: "string" }, category: { type: "string" } }, required: ["query"] },
      createdAt: new Date(0).toISOString()
    },
    {
      id: "built-in:compareProducts", tenantId, name: "compareProducts",
      description: "对比两款当前租户商品的参数、价格和库存。", builtIn: true, scope: "global" as const,
      inputSchema: { type: "object", properties: { productIds: { type: "array", minItems: 2, maxItems: 2, items: { type: "string" } } } },
      createdAt: new Date(0).toISOString()
    }
  ];
}

function mapTenantTool(tool: typeof tenantToolDefinitions.$inferSelect) {
  return {
    id: `${tool.tenantId}:${tool.name}`,
    tenantId: tool.tenantId,
    name: tool.name,
    description: tool.description,
    builtIn: false,
    scope: "tenant" as const,
    inputSchema: tool.inputSchema,
    createdAt: tool.createdAt.toISOString()
  };
}


async function getProviderConfig(db: AppDatabase, tenantId: string, kind: "llm" | "knowledge") {
  const rows = await db.select().from(tenantProviderConfigs).where(and(
    eq(tenantProviderConfigs.tenantId, tenantId),
    eq(tenantProviderConfigs.kind, kind)
  )).limit(1);
  const config = toRecord(rows[0]?.config);
  const hasApiKey = typeof config.apiKey === "string" && config.apiKey.length > 0;
  if (kind === "llm") {
    return {
      tenantId,
      endpoint: typeof config.endpoint === "string" ? config.endpoint : "",
      model: typeof config.model === "string" ? config.model : "",
      hasApiKey,
      timeoutMs: typeof config.timeoutMs === "number" ? config.timeoutMs : 10_000,
      temperature: typeof config.temperature === "number" ? config.temperature : undefined,
      extra: toRecord(config.extra)
    };
  }

  return {
    tenantId,
    endpoint: typeof config.endpoint === "string" ? config.endpoint : "",
    hasApiKey,
    topK: typeof config.topK === "number" ? config.topK : 3,
    timeoutMs: typeof config.timeoutMs === "number" ? config.timeoutMs : 10_000,
    extra: toRecord(config.extra)
  };
}

async function saveProviderConfig(db: AppDatabase, tenantId: string, kind: "llm" | "knowledge", input: z.input<typeof providerConfigInputSchema>) {
  const existing = await getRawProviderConfig(db, tenantId, kind);
  const nextConfig: Record<string, unknown> = {
    ...existing,
    endpoint: input.endpoint,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.topK !== undefined ? { topK: input.topK } : {}),
    timeoutMs: input.timeoutMs,
    ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
    extra: input.extra ?? {}
  };

  if (input.clearApiKey === true) {
    delete nextConfig.apiKey;
  } else if (input.apiKey !== undefined && input.apiKey.trim().length > 0) {
    nextConfig.apiKey = input.apiKey;
  }

  await db.insert(tenantProviderConfigs).values({
    tenantId,
    kind,
    config: nextConfig
  }).onConflictDoUpdate({
    target: [tenantProviderConfigs.tenantId, tenantProviderConfigs.kind],
    set: { config: nextConfig, updatedAt: new Date() }
  });
  return getProviderConfig(db, tenantId, kind);
}

async function getRawProviderConfig(db: AppDatabase, tenantId: string, kind: "llm" | "knowledge"): Promise<Record<string, unknown>> {
  const rows = await db.select().from(tenantProviderConfigs).where(and(
    eq(tenantProviderConfigs.tenantId, tenantId),
    eq(tenantProviderConfigs.kind, kind)
  )).limit(1);
  return toRecord(rows[0]?.config);
}

async function countConversations(db: AppDatabase, tenantId: string | undefined, since: Date): Promise<number> {
  const rows = tenantId === undefined
    ? await db.select({ count: sql<number>`count(*)::int` }).from(conversations).where(gte(conversations.createdAt, since))
    : await db.select({ count: sql<number>`count(*)::int` }).from(conversations).where(and(eq(conversations.tenantId, tenantId), gte(conversations.createdAt, since)));
  return rows[0]?.count ?? 0;
}

async function countFlowResults(db: AppDatabase, tenantId: string | undefined, since: Date, status: string): Promise<number> {
  const rows = tenantId === undefined
    ? await db.select({ count: sql<number>`count(*)::int` }).from(flowResults).where(and(eq(flowResults.status, status), gte(flowResults.createdAt, since)))
    : await db.select({ count: sql<number>`count(*)::int` }).from(flowResults).where(and(eq(flowResults.tenantId, tenantId), eq(flowResults.status, status), gte(flowResults.createdAt, since)));
  return rows[0]?.count ?? 0;
}

async function listRecentEvents(db: AppDatabase, tenantId: string | undefined) {
  const rows = tenantId === undefined
    ? await db.select().from(conversationEvents).orderBy(desc(conversationEvents.createdAt)).limit(10)
    : await db.select().from(conversationEvents).where(eq(conversationEvents.tenantId, tenantId)).orderBy(desc(conversationEvents.createdAt)).limit(10);
  return rows.map((row) => ({
    id: row.id,
    kind: row.type,
    tenantId: row.tenantId,
    createdAt: row.createdAt.toISOString(),
    summary: `${row.type} · ${row.conversationId}`
  }));
}
