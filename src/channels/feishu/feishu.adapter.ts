import { z } from "zod";
import type { ChannelAdapter } from "../adapter.js";
import { ChannelType, type NormalizedIncomingMessage, type OutboundMessage } from "../../types/channel.js";
import type { TenantChannelConfig, TenantConfigStore } from "../../tenant/tenant-config-store.js";

type FeishuIntegrationConfig = {
  tenantId: string;
  externalTenantId: string | undefined;
  verificationToken: string | undefined;
  appId: string | undefined;
  appSecret: string | undefined;
  apiBaseUrl: string | undefined;
  receiveIdType: string | undefined;
  sendTimeoutMs?: number | undefined;
};

type FeishuRequest = {
  tenantId?: string;
  body?: unknown;
  log?: WebhookDebugLogger;
};

type WebhookDebugLogger = {
  info(payload: Record<string, unknown>, message: string): void;
  warn(payload: Record<string, unknown>, message: string): void;
};

const feishuEventSchema = z.object({
  schema: z.string().optional(),
  header: z.object({
    event_id: z.string().min(1),
    event_type: z.string().min(1),
    token: z.string().optional(),
    app_id: z.string().optional(),
    tenant_key: z.string().optional()
  }),
  event: z.object({
    sender: z.object({
      sender_id: z.object({
        open_id: z.string().min(1).nullable().optional(),
        user_id: z.string().min(1).nullable().optional(),
        union_id: z.string().min(1).nullable().optional()
      }),
      sender_type: z.string(),
      tenant_key: z.string().optional()
    }),
    message: z.object({
      message_id: z.string().min(1),
      chat_id: z.string().min(1),
      chat_type: z.string().optional(),
      message_type: z.string(),
      content: z.string().min(1),
      mentions: z.array(z.object({ key: z.string().optional() }).passthrough()).optional()
    })
  })
});

const feishuChallengeSchema = z.object({
  challenge: z.string().min(1),
  token: z.string().min(1),
  type: z.string().optional()
});

const feishuTextContentSchema = z.object({ text: z.string().min(1) });

const feishuTokenResponseSchema = z.object({
  code: z.number(),
  msg: z.string().optional(),
  tenant_access_token: z.string().optional(),
  expire: z.number().optional()
});

const feishuSendResponseSchema = z.object({
  code: z.number(),
  msg: z.string().optional()
}).passthrough();

export class FeishuAdapter implements ChannelAdapter {
  public readonly channel = ChannelType.Feishu;
  private readonly configsByTenant = new Map<string, FeishuIntegrationConfig>();
  private readonly tokenCache = new Map<string, { token: string; expiresAt: number }>();

  public constructor(
    configs: FeishuIntegrationConfig[] = [],
    private readonly tenantConfigStore?: TenantConfigStore
  ) {
    for (const config of configs) {
      this.configsByTenant.set(config.tenantId, config);
    }
  }

  public async verify(request: unknown): Promise<{ tenantId: string } | null> {
    const parsedRequest = request as FeishuRequest;
    const parsedChallenge = feishuChallengeSchema.safeParse(parsedRequest.body);
    const challengeResult = await this.verifyChallenge(parsedRequest, parsedChallenge);

    if (challengeResult !== undefined) {
      return challengeResult;
    }

    const parsedEvent = feishuEventSchema.safeParse(parsedRequest.body);
    const tenantIdFromRoute = parsedRequest.tenantId;
    const externalTenantId = parsedEvent.success
      ? parsedEvent.data.header.tenant_key ?? parsedEvent.data.event.sender.tenant_key
      : undefined;
    const config = await this.resolveConfig({ tenantId: tenantIdFromRoute, externalTenantId });

    this.debug(parsedRequest, "feishu verify started", {
      tenantIdFromRoute,
      externalTenantId,
      resolvedTenantId: config?.tenantId ?? tenantIdFromRoute,
      eventType: parsedEvent.success ? parsedEvent.data.header.event_type : undefined
    });

    if (!parsedEvent.success || config === undefined || config.tenantId.trim().length === 0) {
      this.warn(parsedRequest, "feishu verify rejected: tenant or payload not resolved", {
        tenantIdFromRoute,
        externalTenantId
      });
      return null;
    }

    if (config.verificationToken === undefined || config.verificationToken.length === 0) {
      this.warn(parsedRequest, "feishu verify rejected: verification token missing", { tenantId: config.tenantId });
      return null;
    }

    if (parsedEvent.data.header.token !== config.verificationToken) {
      this.warn(parsedRequest, "feishu verify rejected: token mismatch", { tenantId: config.tenantId });
      return null;
    }

    if (config.appId !== undefined && parsedEvent.data.header.app_id !== undefined && parsedEvent.data.header.app_id !== config.appId) {
      this.warn(parsedRequest, "feishu verify rejected: app id mismatch", { tenantId: config.tenantId });
      return null;
    }

    this.debug(parsedRequest, "feishu verify accepted", { tenantId: config.tenantId });
    return { tenantId: config.tenantId };
  }

  private async verifyChallenge(
    request: FeishuRequest,
    parsedChallenge: z.SafeParseReturnType<unknown, z.infer<typeof feishuChallengeSchema>>
  ): Promise<{ tenantId: string } | null | undefined> {
    if (!parsedChallenge.success) {
      return undefined;
    }

    const config = await this.resolveConfig({ tenantId: request.tenantId });

    if (config?.verificationToken === undefined || config.verificationToken.length === 0) {
      this.warn(request, "feishu challenge rejected: verification token missing", { tenantId: request.tenantId });
      return null;
    }

    if (parsedChallenge.data.token !== config.verificationToken) {
      this.warn(request, "feishu challenge rejected: token mismatch", { tenantId: config.tenantId });
      return null;
    }

    this.debug(request, "feishu challenge accepted", { tenantId: config.tenantId });
    return { tenantId: config.tenantId };
  }

  public async normalize(tenantId: string, payload: unknown): Promise<NormalizedIncomingMessage[]> {
    const parsed = feishuEventSchema.safeParse(payload);

    if (!parsed.success) {
      console.log("[FeishuAdapter] normalize skipped", { tenantId, reason: "invalid_payload" });
      return [];
    }

    if (parsed.data.header.event_type !== "im.message.receive_v1") {
      console.log("[FeishuAdapter] normalize skipped", {
        tenantId,
        reason: "unsupported_event_type",
        eventType: parsed.data.header.event_type,
        eventId: parsed.data.header.event_id
      });
      return [];
    }

    const senderId = parsed.data.event.sender.sender_id;
    const message = parsed.data.event.message;

    if (parsed.data.event.sender.sender_type !== "user") {
      console.log("[FeishuAdapter] normalize skipped", {
        tenantId,
        reason: "non_user_sender",
        senderType: parsed.data.event.sender.sender_type,
        eventId: parsed.data.header.event_id,
        messageId: message.message_id,
        chatId: message.chat_id,
        openId: senderId.open_id,
        userId: senderId.user_id,
        unionId: senderId.union_id
      });
      return [];
    }

    if (message.message_type !== "text") {
      console.log("[FeishuAdapter] normalize skipped", {
        tenantId,
        reason: "non_text_message",
        messageType: message.message_type,
        eventId: parsed.data.header.event_id,
        messageId: message.message_id,
        chatId: message.chat_id,
        openId: senderId.open_id,
        userId: senderId.user_id,
        unionId: senderId.union_id
      });
      return [];
    }

    const text = this.parseText(message.content, message.mentions);

    if (text.length === 0) {
      console.log("[FeishuAdapter] normalize skipped", {
        tenantId,
        reason: "empty_text",
        eventId: parsed.data.header.event_id,
        messageId: message.message_id,
        chatId: message.chat_id,
        openId: senderId.open_id,
        userId: senderId.user_id,
        unionId: senderId.union_id,
        contentPreview: message.content.slice(0, 200)
      });
      return [];
    }

    const userId = senderId.open_id ?? senderId.user_id ?? senderId.union_id;

    if (userId == null) {
      console.log("[FeishuAdapter] normalize skipped", {
        tenantId,
        reason: "missing_sender_id",
        eventId: parsed.data.header.event_id,
        messageId: message.message_id,
        chatId: message.chat_id
      });
      return [];
    }

    console.log("[FeishuAdapter] normalized incoming ids", {
      tenantId,
      eventId: parsed.data.header.event_id,
      messageId: parsed.data.event.message.message_id,
      chatId: parsed.data.event.message.chat_id,
      chatType: parsed.data.event.message.chat_type,
      openId: senderId.open_id,
      userId: senderId.user_id,
      unionId: senderId.union_id,
      selectedUserId: userId
    });

    return [{
      tenantId,
      channel: ChannelType.Feishu,
      userId,
      sessionId: parsed.data.event.message.chat_id,
      messageId: parsed.data.event.message.message_id,
      text,
      raw: payload,
      metadata: {
        externalConversationId: parsed.data.event.message.chat_id,
        feishuTenantKey: parsed.data.header.tenant_key ?? parsed.data.event.sender.tenant_key,
        chatType: parsed.data.event.message.chat_type,
        eventId: parsed.data.header.event_id
      }
    }];
  }

  public async send(message: OutboundMessage): Promise<void> {
    const config = await this.resolveConfig({ tenantId: message.tenantId });

    if (config?.appId === undefined || config.appSecret === undefined) {
      throw new Error(`Feishu integration is not configured for tenant: ${message.tenantId}`);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.sendTimeoutMs ?? 10_000);
    timeout.unref?.();

    try {
      const token = await this.getTenantAccessToken(config, controller.signal);
      const apiBaseUrl = this.apiBaseUrl(config);
      const receiveIdType = config.receiveIdType ?? "chat_id";
      const url = `${apiBaseUrl}/open-apis/im/v1/messages?receive_id_type=${encodeURIComponent(receiveIdType)}`;
      const requestBody = {
        receive_id: message.externalConversationId,
        msg_type: "text",
        content: JSON.stringify({ text: message.content }),
        uuid: message.id.slice(0, 50)
      };

      console.log("[FeishuAdapter] send request", {
        tenantId: message.tenantId,
        url,
        receiveIdType,
        receiveId: message.externalConversationId
      });

      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json; charset=utf-8",
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });
      const responseBody = await response.text();

      if (!response.ok) {
        throw new Error(`Feishu send failed: ${response.status} ${responseBody.slice(0, 200)}`);
      }

      const parsed = feishuSendResponseSchema.safeParse(parseJson(responseBody));

      if (!parsed.success || parsed.data.code !== 0) {
        throw new Error(`Feishu send failed: ${parsed.success ? parsed.data.code : "invalid_response"} ${responseBody.slice(0, 200)}`);
      }

      console.log("[FeishuAdapter] send success", { tenantId: message.tenantId, status: response.status });
    } finally {
      clearTimeout(timeout);
    }
  }

  private async getTenantAccessToken(config: FeishuIntegrationConfig, signal: AbortSignal): Promise<string> {
    const cached = this.tokenCache.get(config.tenantId);

    if (cached !== undefined && cached.expiresAt > Date.now() + 60_000) {
      return cached.token;
    }

    if (config.appId === undefined || config.appSecret === undefined) {
      throw new Error(`Feishu app credentials are not configured for tenant: ${config.tenantId}`);
    }

    const url = `${this.apiBaseUrl(config)}/open-apis/auth/v3/tenant_access_token/internal`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ app_id: config.appId, app_secret: config.appSecret }),
      signal
    });
    const responseBody = await response.text();

    if (!response.ok) {
      throw new Error(`Feishu token request failed: ${response.status} ${responseBody.slice(0, 200)}`);
    }

    const parsed = feishuTokenResponseSchema.safeParse(parseJson(responseBody));

    if (!parsed.success || parsed.data.code !== 0 || parsed.data.tenant_access_token === undefined) {
      throw new Error(`Feishu token request failed: ${parsed.success ? parsed.data.code : "invalid_response"}`);
    }

    const ttlMs = Math.max((parsed.data.expire ?? 7200) - 120, 60) * 1000;
    this.tokenCache.set(config.tenantId, { token: parsed.data.tenant_access_token, expiresAt: Date.now() + ttlMs });
    return parsed.data.tenant_access_token;
  }

  private parseText(content: string, mentions: Array<{ key?: string | undefined }> | undefined): string {
    const parsed = feishuTextContentSchema.safeParse(parseJson(content));

    if (!parsed.success) {
      return "";
    }

    let text = parsed.data.text;

    for (const mention of mentions ?? []) {
      if (mention.key !== undefined && mention.key.length > 0) {
        text = text.replaceAll(mention.key, "");
      }
    }

    return text.trim();
  }

  private async resolveConfig(input: {
    tenantId?: string | undefined;
    externalTenantId?: string | undefined;
  }): Promise<FeishuIntegrationConfig | undefined> {
    if (input.tenantId !== undefined) {
      const staticConfig = this.configsByTenant.get(input.tenantId);

      if (staticConfig !== undefined) {
        return staticConfig;
      }
    }

    if (this.tenantConfigStore === undefined) {
      return undefined;
    }

    const dbConfig = await this.getDbConfig(input);
    return dbConfig === undefined ? undefined : mapTenantChannelConfig(dbConfig);
  }

  private async getDbConfig(input: {
    tenantId?: string | undefined;
    externalTenantId?: string | undefined;
  }): Promise<TenantChannelConfig | undefined> {
    if (this.tenantConfigStore === undefined) {
      return undefined;
    }

    if (input.tenantId !== undefined) {
      const byTenant = await this.tenantConfigStore.getChannelConfig({
        tenantId: input.tenantId,
        channel: ChannelType.Feishu
      });

      if (byTenant !== undefined) {
        return byTenant;
      }
    }

    if (input.externalTenantId !== undefined) {
      return this.tenantConfigStore.getChannelConfig({
        externalTenantId: input.externalTenantId,
        channel: ChannelType.Feishu
      });
    }

    return undefined;
  }

  private apiBaseUrl(config: FeishuIntegrationConfig): string {
    return config.apiBaseUrl ?? "https://open.feishu.cn";
  }

  private debug(request: FeishuRequest, message: string, payload: Record<string, unknown>): void {
    request.log?.info(payload, message);
  }

  private warn(request: FeishuRequest, message: string, payload: Record<string, unknown>): void {
    request.log?.warn(payload, message);
  }
}

function mapTenantChannelConfig(row: TenantChannelConfig): FeishuIntegrationConfig {
  return {
    tenantId: row.tenantId,
    externalTenantId: row.externalTenantId ?? undefined,
    verificationToken: optionalString(row.config.verificationToken),
    appId: optionalString(row.config.appId),
    appSecret: optionalString(row.config.appSecret),
    apiBaseUrl: optionalString(row.config.apiBaseUrl),
    receiveIdType: optionalString(row.config.receiveIdType),
    sendTimeoutMs: optionalNumber(row.config.sendTimeoutMs)
  };
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}
