import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { AppDatabase } from "../../db/drizzle.js";
import { adminAccounts, adminSessions, tenantChannelConfigs, tenants } from "../../db/schema/index.js";
import { ChannelType, channelTypeSchema } from "../../types/channel.js";

const SESSION_COOKIE = "convo_admin_session";

const channelSaveInputSchema = z.object({
  channel: channelTypeSchema,
  externalTenantId: z.string().min(1).nullable().optional(),
  inboxId: z.string().min(1).nullable().optional(),
  status: z.enum(["active", "inactive"]).default("active"),
  config: z.object({
    webhookSecret: z.string().optional(),
    clearWebhookSecret: z.boolean().optional(),
    verificationToken: z.string().optional(),
    clearVerificationToken: z.boolean().optional(),
    apiBaseUrl: z.string().url().optional(),
    apiKey: z.string().optional(),
    apiSecret: z.string().optional(),
    clearApiCredentials: z.boolean().optional(),
    appId: z.string().optional(),
    appSecret: z.string().optional(),
    clearAppCredentials: z.boolean().optional(),
    corpId: z.string().optional(),
    corpSecret: z.string().optional(),
    clearCorpCredentials: z.boolean().optional(),
    callbackToken: z.string().optional(),
    clearCallbackToken: z.boolean().optional(),
    encodingAesKey: z.string().optional(),
    clearEncodingAesKey: z.boolean().optional(),
    openKfId: z.string().optional(),
    receiveIdType: z.string().optional(),
    sendTimeoutMs: z.number().int().positive().optional(),
    extra: z.record(z.unknown()).default({})
  }).strict()
}).strict();

type ChannelSaveInput = z.output<typeof channelSaveInputSchema>;

type ChannelAdminRoutesOptions = {
  db: AppDatabase;
};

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

export async function registerChannelAdminRoutes(app: FastifyInstance, options: ChannelAdminRoutesOptions): Promise<void> {
  const { db } = options;

  app.get("/api/admin/channels/capabilities", route(async (request) => {
    await requireActor(db, request);
    return channelCapabilities();
  }));

  app.get("/api/admin/channels", route(async (request) => {
    const actor = await requireActor(db, request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request));
    const rows = await db.select().from(tenantChannelConfigs).where(eq(tenantChannelConfigs.tenantId, tenantId))
      .orderBy(desc(tenantChannelConfigs.updatedAt));
    return rows.map(mapChannelConfig);
  }));

  app.get("/api/admin/channels/:channel", route(async (request) => {
    const actor = await requireActor(db, request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request));
    const channel = parseChannel(readParam(request, "channel"));
    const rows = await db.select().from(tenantChannelConfigs).where(and(
      eq(tenantChannelConfigs.tenantId, tenantId),
      eq(tenantChannelConfigs.channel, channel)
    )).limit(1);
    return rows[0] === undefined ? defaultChannelConfig(tenantId, channel) : mapChannelConfig(rows[0]);
  }));

  app.put("/api/admin/channels/:channel", route(async (request) => {
    const actor = await requireActor(db, request);
    assertJsonRequest(request);
    const tenantId = await resolveTenantScope(db, actor, readQueryTenantId(request));
    const channel = parseChannel(readParam(request, "channel"));
    const input = parseBody(channelSaveInputSchema, request.body);

    if (input.channel !== channel) {
      throw new HttpError(400, "channel_mismatch", "路径 channel 与请求体 channel 不一致");
    }

    if (channel !== ChannelType.Libredesk && channel !== ChannelType.Feishu && channel !== ChannelType.WecomKf) {
      throw new HttpError(400, "channel_not_supported", "当前后台支持配置 Libredesk、飞书和企业微信客服，其他渠道即将支持");
    }

    const existingRows = await db.select().from(tenantChannelConfigs).where(and(
      eq(tenantChannelConfigs.tenantId, tenantId),
      eq(tenantChannelConfigs.channel, channel)
    )).limit(1);
    const existing = existingRows[0];
    const config = mergeChannelConfig(existing?.config, input);

    const rows = await db.insert(tenantChannelConfigs).values({
      tenantId,
      channel,
      externalTenantId: input.externalTenantId ?? null,
      inboxId: input.inboxId ?? null,
      status: input.status,
      config
    }).onConflictDoUpdate({
      target: [tenantChannelConfigs.tenantId, tenantChannelConfigs.channel],
      set: {
        externalTenantId: input.externalTenantId ?? null,
        inboxId: input.inboxId ?? null,
        status: input.status,
        config,
        updatedAt: new Date()
      }
    }).returning();

    return mapChannelConfig(requireRow(rows[0], "channel_save_failed", "渠道配置保存失败"));
  }));
}

function channelCapabilities() {
  return [
    { channel: ChannelType.Libredesk, label: "Libredesk", enabled: true },
    { channel: ChannelType.Feishu, label: "飞书", enabled: true },
    { channel: ChannelType.WecomKf, label: "企业微信客服", enabled: true },
    { channel: ChannelType.WechatOfficial, label: "微信公众号", enabled: false, disabledReason: "即将支持" },
    { channel: "telegram", label: "Telegram", enabled: false, disabledReason: "即将支持" }
  ];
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
  return reply.status(500).send({ code: "admin_internal_error", message: "Channel Admin API 处理失败" });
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

async function resolveTenantScope(db: AppDatabase, actor: AdminActor, requestedTenantId: string | undefined): Promise<string> {
  if (actor.role === "tenant_admin") {
    if (actor.tenantId === null) throw new HttpError(403, "invalid_actor", "租户管理员缺少租户绑定");
    return actor.tenantId;
  }

  if (requestedTenantId !== undefined) {
    await assertTenantExists(db, requestedTenantId);
    return requestedTenantId;
  }

  const rows = await db.select().from(tenants).orderBy(desc(tenants.createdAt)).limit(1);
  const tenant = rows[0];
  if (tenant === undefined) throw new HttpError(400, "tenant_required", "请先创建或选择租户");
  return tenant.id;
}

async function assertTenantExists(db: AppDatabase, tenantId: string): Promise<void> {
  const rows = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (rows[0] === undefined) throw new HttpError(404, "tenant_not_found", "租户不存在");
}

function parseChannel(value: string): ChannelType {
  const parsed = channelTypeSchema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, "invalid_channel", "渠道类型无效");
  return parsed.data;
}

function mergeChannelConfig(existing: unknown, input: ChannelSaveInput): Record<string, unknown> {
  const current = toRecord(existing);
  const next: Record<string, unknown> = { ...current, ...input.config.extra };

  if (input.config.clearWebhookSecret === true) {
    delete next.webhookSecret;
  } else if (input.config.webhookSecret !== undefined && input.config.webhookSecret.trim().length > 0) {
    next.webhookSecret = input.config.webhookSecret;
  }

  if (input.config.clearVerificationToken === true) {
    delete next.verificationToken;
  } else if (input.config.verificationToken !== undefined && input.config.verificationToken.trim().length > 0) {
    next.verificationToken = input.config.verificationToken;
  }

  if (input.config.clearCallbackToken === true) {
    delete next.callbackToken;
  } else if (input.config.callbackToken !== undefined && input.config.callbackToken.trim().length > 0) {
    next.callbackToken = input.config.callbackToken;
  }

  if (input.config.clearEncodingAesKey === true) {
    delete next.encodingAesKey;
  } else if (input.config.encodingAesKey !== undefined && input.config.encodingAesKey.trim().length > 0) {
    next.encodingAesKey = input.config.encodingAesKey;
  }

  if (input.config.apiBaseUrl !== undefined) next.apiBaseUrl = input.config.apiBaseUrl;
  if (input.config.openKfId !== undefined && input.config.openKfId.trim().length > 0) next.openKfId = input.config.openKfId;
  if (input.config.receiveIdType !== undefined && input.config.receiveIdType.trim().length > 0) {
    next.receiveIdType = input.config.receiveIdType;
  }
  if (input.config.sendTimeoutMs !== undefined) next.sendTimeoutMs = input.config.sendTimeoutMs;

  if (input.config.clearApiCredentials === true) {
    delete next.apiKey;
    delete next.apiSecret;
  } else {
    if (input.config.apiKey !== undefined && input.config.apiKey.trim().length > 0) next.apiKey = input.config.apiKey;
    if (input.config.apiSecret !== undefined && input.config.apiSecret.trim().length > 0) next.apiSecret = input.config.apiSecret;
  }

  if (input.config.clearAppCredentials === true) {
    delete next.appId;
    delete next.appSecret;
  } else {
    if (input.config.appId !== undefined && input.config.appId.trim().length > 0) next.appId = input.config.appId;
    if (input.config.appSecret !== undefined && input.config.appSecret.trim().length > 0) next.appSecret = input.config.appSecret;
  }

  if (input.config.clearCorpCredentials === true) {
    delete next.corpId;
    delete next.corpSecret;
  } else {
    if (input.config.corpId !== undefined && input.config.corpId.trim().length > 0) next.corpId = input.config.corpId;
    if (input.config.corpSecret !== undefined && input.config.corpSecret.trim().length > 0) next.corpSecret = input.config.corpSecret;
  }

  return next;
}

function defaultChannelConfig(tenantId: string, channel: ChannelType) {
  return {
    tenantId,
    channel,
    externalTenantId: null,
    inboxId: null,
    status: "inactive",
    config: {},
    hasWebhookSecret: false,
    hasApiCredentials: false,
    hasVerificationToken: false,
    hasAppCredentials: false,
    hasCallbackToken: false,
    hasEncodingAesKey: false,
    hasCorpCredentials: false,
    createdAt: null,
    updatedAt: null
  };
}

function mapChannelConfig(row: typeof tenantChannelConfigs.$inferSelect) {
  const config = toRecord(row.config);
  const apiKey = typeof config.apiKey === "string" && config.apiKey.length > 0;
  const apiSecret = typeof config.apiSecret === "string" && config.apiSecret.length > 0;
  const appId = typeof config.appId === "string" && config.appId.length > 0;
  const appSecret = typeof config.appSecret === "string" && config.appSecret.length > 0;
  const corpId = typeof config.corpId === "string" && config.corpId.length > 0;
  const corpSecret = typeof config.corpSecret === "string" && config.corpSecret.length > 0;

  return {
    tenantId: row.tenantId,
    channel: row.channel,
    externalTenantId: row.externalTenantId,
    inboxId: row.inboxId,
    status: row.status,
    config: sanitizeConfig(config),
    hasWebhookSecret: typeof config.webhookSecret === "string" && config.webhookSecret.length > 0,
    hasApiCredentials: apiKey && apiSecret,
    hasVerificationToken: typeof config.verificationToken === "string" && config.verificationToken.length > 0,
    hasAppCredentials: appId && appSecret,
    hasCallbackToken: typeof config.callbackToken === "string" && config.callbackToken.length > 0,
    hasEncodingAesKey: typeof config.encodingAesKey === "string" && config.encodingAesKey.length > 0,
    hasCorpCredentials: corpId && corpSecret,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function sanitizeConfig(config: Record<string, unknown>): Record<string, unknown> {
  const {
    webhookSecret: _webhookSecret,
    verificationToken: _verificationToken,
    apiKey: _apiKey,
    apiSecret: _apiSecret,
    appSecret: _appSecret,
    corpSecret: _corpSecret,
    callbackToken: _callbackToken,
    encodingAesKey: _encodingAesKey,
    ...rest
  } = config;
  return rest;
}

function requireRow<T>(row: T | undefined, code: string, message: string): T {
  if (row === undefined) throw new HttpError(404, code, message);
  return row;
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
