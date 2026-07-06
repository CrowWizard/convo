import { createDecipheriv, createHash } from "node:crypto";
import { z } from "zod";
import type { ChannelAdapter } from "../adapter.js";
import { ChannelType, type NormalizedIncomingMessage, type OutboundMessage } from "../../types/channel.js";
import type { TenantChannelConfig, TenantConfigStore } from "../../tenant/tenant-config-store.js";

type WecomKfIntegrationConfig = {
  tenantId: string;
  externalTenantId: string | undefined;
  corpId: string | undefined;
  corpSecret: string | undefined;
  callbackToken: string | undefined;
  encodingAesKey: string | undefined;
  openKfId: string | undefined;
  apiBaseUrl: string | undefined;
  sendTimeoutMs?: number | undefined;
};

type WecomKfRequest = {
  tenantId?: string;
  query?: Record<string, unknown>;
  body?: unknown;
  rawBody?: Buffer | string;
  log?: WebhookDebugLogger;
};

type WebhookDebugLogger = {
  info(payload: Record<string, unknown>, message: string): void;
  warn(payload: Record<string, unknown>, message: string): void;
};

type DecryptedKfEvent = {
  token: string | undefined;
  openKfId: string | undefined;
};

const accessTokenResponseSchema = z.object({
  errcode: z.number().optional(),
  errmsg: z.string().optional(),
  access_token: z.string().optional(),
  expires_in: z.number().optional()
});

const syncMessageResponseSchema = z.object({
  errcode: z.number(),
  errmsg: z.string().optional(),
  next_cursor: z.string().optional(),
  msg_list: z.array(z.object({
    msgid: z.string().min(1),
    open_kfid: z.string().min(1),
    external_userid: z.string().min(1).optional(),
    origin: z.number().optional(),
    msgtype: z.string(),
    text: z.object({ content: z.string().min(1) }).optional()
  }).passthrough()).default([])
});

const sendMessageResponseSchema = z.object({
  errcode: z.number(),
  errmsg: z.string().optional(),
  msgid: z.string().optional()
});

export class WecomKfAdapter implements ChannelAdapter {
  public readonly channel = ChannelType.WecomKf;
  private readonly configsByTenant = new Map<string, WecomKfIntegrationConfig>();
  private readonly accessTokenCache = new Map<string, { token: string; expiresAt: number }>();
  private readonly cursorByTenantAndKf = new Map<string, string>();

  public constructor(
    configs: WecomKfIntegrationConfig[] = [],
    private readonly tenantConfigStore?: TenantConfigStore
  ) {
    for (const config of configs) {
      this.configsByTenant.set(config.tenantId, config);
    }
  }

  public async verify(request: unknown): Promise<{ tenantId: string; challenge?: string | undefined } | null> {
    const parsedRequest = request as WecomKfRequest;
    const config = await this.resolveConfig({ tenantId: parsedRequest.tenantId });

    if (config === undefined || config.callbackToken === undefined || config.encodingAesKey === undefined) {
      this.warn(parsedRequest, "wecom kf verify rejected: config missing", { tenantId: parsedRequest.tenantId });
      return null;
    }

    const signature = stringQuery(parsedRequest.query, "msg_signature");
    const timestamp = stringQuery(parsedRequest.query, "timestamp");
    const nonce = stringQuery(parsedRequest.query, "nonce");
    const echo = stringQuery(parsedRequest.query, "echostr");
    const encrypted = echo ?? readXmlValue(this.rawBodyText(parsedRequest), "Encrypt");

    if (signature === undefined || timestamp === undefined || nonce === undefined || encrypted === undefined) {
      this.warn(parsedRequest, "wecom kf verify rejected: signature params missing", { tenantId: config.tenantId });
      return null;
    }

    if (!this.isValidSignature(config.callbackToken, timestamp, nonce, encrypted, signature)) {
      this.warn(parsedRequest, "wecom kf verify rejected: signature mismatch", { tenantId: config.tenantId });
      return null;
    }

    if (echo !== undefined) {
      const challenge = this.decrypt(config, echo);
      this.debug(parsedRequest, "wecom kf challenge accepted", { tenantId: config.tenantId });
      return { tenantId: config.tenantId, challenge };
    }

    this.debug(parsedRequest, "wecom kf verify accepted", { tenantId: config.tenantId });
    return { tenantId: config.tenantId };
  }

  public async normalize(tenantId: string, payload: unknown): Promise<NormalizedIncomingMessage[]> {
    const config = await this.resolveConfig({ tenantId });

    if (config?.corpId === undefined || config.corpSecret === undefined || config.encodingAesKey === undefined) {
      return [];
    }

    const body = typeof payload === "string" ? payload : "";
    const encrypted = readXmlValue(body, "Encrypt");

    if (encrypted === undefined) {
      return [];
    }

    const event = parseKfEvent(this.decrypt(config, encrypted));
    const token = event.token;
    const openKfId = event.openKfId ?? config.openKfId;

    if (token === undefined || openKfId === undefined) {
      return [];
    }

    const accessToken = await this.getAccessToken(config);
    const messages = await this.syncMessages(config, accessToken, token, openKfId);

    return messages.map((message) => ({
      tenantId,
      channel: ChannelType.WecomKf,
      userId: message.externalUserId,
      sessionId: `${openKfId}:${message.externalUserId}`,
      messageId: message.messageId,
      text: message.text,
      raw: payload,
      metadata: {
        externalConversationId: `${openKfId}:${message.externalUserId}`,
        openKfId,
        externalUserId: message.externalUserId
      }
    }));
  }

  public async send(message: OutboundMessage): Promise<void> {
    const config = await this.resolveConfig({ tenantId: message.tenantId });

    if (config?.corpId === undefined || config.corpSecret === undefined) {
      throw new Error(`WeCom KF integration is not configured for tenant: ${message.tenantId}`);
    }

    const ids = parseExternalConversationId(message.externalConversationId);
    const openKfId = ids.openKfId ?? config.openKfId;

    if (openKfId === undefined || ids.externalUserId === undefined) {
      throw new Error(`WeCom KF outbound target is invalid for tenant: ${message.tenantId}`);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.sendTimeoutMs ?? 10_000);
    timeout.unref?.();

    try {
      const accessToken = await this.getAccessToken(config, controller.signal);
      const url = `${this.apiBaseUrl(config)}/cgi-bin/kf/send_msg?access_token=${encodeURIComponent(accessToken)}`;
      const requestBody = {
        touser: ids.externalUserId,
        open_kfid: openKfId,
        msgid: safeMsgId(message.id),
        msgtype: "text",
        text: { content: message.content.slice(0, 2048) }
      };

      console.log("[WecomKfAdapter] send request", { tenantId: message.tenantId, url, openKfId });
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });
      const responseBody = await response.text();
      const parsed = sendMessageResponseSchema.safeParse(parseJson(responseBody));

      if (!response.ok || !parsed.success || parsed.data.errcode !== 0) {
        throw new Error(`WeCom KF send failed: ${response.status} ${responseBody.slice(0, 200)}`);
      }

      console.log("[WecomKfAdapter] send success", { tenantId: message.tenantId, status: response.status });
    } finally {
      clearTimeout(timeout);
    }
  }

  private async syncMessages(
    config: WecomKfIntegrationConfig,
    accessToken: string,
    eventToken: string,
    openKfId: string
  ): Promise<Array<{ messageId: string; externalUserId: string; text: string }>> {
    const cursorKey = `${config.tenantId}:${openKfId}`;
    const cursor = this.cursorByTenantAndKf.get(cursorKey);
    const url = `${this.apiBaseUrl(config)}/cgi-bin/kf/sync_msg?access_token=${encodeURIComponent(accessToken)}`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cursor, token: eventToken, limit: 1000, open_kfid: openKfId })
    });
    const responseBody = await response.text();
    const parsed = syncMessageResponseSchema.safeParse(parseJson(responseBody));

    if (!response.ok || !parsed.success || parsed.data.errcode !== 0) {
      throw new Error(`WeCom KF sync_msg failed: ${response.status} ${responseBody.slice(0, 200)}`);
    }

    if (parsed.data.next_cursor !== undefined && parsed.data.next_cursor.length > 0) {
      this.cursorByTenantAndKf.set(cursorKey, parsed.data.next_cursor);
    }

    return parsed.data.msg_list
      .filter((message) => message.origin === 3 && message.msgtype === "text" && message.external_userid !== undefined)
      .map((message) => ({
        messageId: message.msgid,
        externalUserId: message.external_userid ?? "",
        text: message.text?.content ?? ""
      }))
      .filter((message) => message.externalUserId.length > 0 && message.text.length > 0);
  }

  private async getAccessToken(config: WecomKfIntegrationConfig, signal?: AbortSignal): Promise<string> {
    const cached = this.accessTokenCache.get(config.tenantId);

    if (cached !== undefined && cached.expiresAt > Date.now() + 60_000) {
      return cached.token;
    }

    if (config.corpId === undefined || config.corpSecret === undefined) {
      throw new Error(`WeCom corp credentials are not configured for tenant: ${config.tenantId}`);
    }

    const url = `${this.apiBaseUrl(config)}/cgi-bin/gettoken?corpid=${encodeURIComponent(config.corpId)}&corpsecret=${encodeURIComponent(config.corpSecret)}`;
    const init: RequestInit = signal === undefined ? { method: "GET" } : { method: "GET", signal };
    const response = await fetch(url, init);
    const responseBody = await response.text();
    const parsed = accessTokenResponseSchema.safeParse(parseJson(responseBody));

    if (!response.ok || !parsed.success || (parsed.data.errcode ?? 0) !== 0 || parsed.data.access_token === undefined) {
      throw new Error(`WeCom token request failed: ${response.status} ${responseBody.slice(0, 200)}`);
    }

    const ttlMs = Math.max((parsed.data.expires_in ?? 7200) - 120, 60) * 1000;
    this.accessTokenCache.set(config.tenantId, { token: parsed.data.access_token, expiresAt: Date.now() + ttlMs });
    return parsed.data.access_token;
  }

  private async resolveConfig(input: { tenantId?: string | undefined }): Promise<WecomKfIntegrationConfig | undefined> {
    if (input.tenantId !== undefined) {
      const staticConfig = this.configsByTenant.get(input.tenantId);

      if (staticConfig !== undefined) {
        return staticConfig;
      }
    }

    if (this.tenantConfigStore === undefined || input.tenantId === undefined) {
      return undefined;
    }

    const dbConfig = await this.tenantConfigStore.getChannelConfig({ tenantId: input.tenantId, channel: ChannelType.WecomKf });
    return dbConfig === undefined ? undefined : mapTenantChannelConfig(dbConfig);
  }

  private decrypt(config: WecomKfIntegrationConfig, encrypted: string): string {
    if (config.encodingAesKey === undefined || config.corpId === undefined) {
      throw new Error(`WeCom callback crypto is not configured for tenant: ${config.tenantId}`);
    }

    const key = Buffer.from(`${config.encodingAesKey}=`, "base64");
    const decipher = createDecipheriv("aes-256-cbc", key, key.subarray(0, 16));
    const decrypted = Buffer.concat([decipher.update(encrypted, "base64"), decipher.final()]);
    const messageLength = decrypted.readUInt32BE(16);
    const message = decrypted.subarray(20, 20 + messageLength).toString("utf8");
    const corpId = decrypted.subarray(20 + messageLength).toString("utf8");

    if (corpId !== config.corpId) {
      throw new Error(`WeCom callback corp id mismatch for tenant: ${config.tenantId}`);
    }

    return message;
  }

  private isValidSignature(token: string, timestamp: string, nonce: string, encrypted: string, signature: string): boolean {
    const expected = createHash("sha1").update([token, timestamp, nonce, encrypted].sort().join("")).digest("hex");
    return expected === signature;
  }

  private rawBodyText(request: WecomKfRequest): string {
    if (typeof request.body === "string") return request.body;
    if (typeof request.rawBody === "string") return request.rawBody;
    if (Buffer.isBuffer(request.rawBody)) return request.rawBody.toString("utf8");
    return "";
  }

  private apiBaseUrl(config: WecomKfIntegrationConfig): string {
    return config.apiBaseUrl ?? "https://qyapi.weixin.qq.com";
  }

  private debug(request: WecomKfRequest, message: string, payload: Record<string, unknown>): void {
    request.log?.info(payload, message);
  }

  private warn(request: WecomKfRequest, message: string, payload: Record<string, unknown>): void {
    request.log?.warn(payload, message);
  }
}

function mapTenantChannelConfig(row: TenantChannelConfig): WecomKfIntegrationConfig {
  return {
    tenantId: row.tenantId,
    externalTenantId: row.externalTenantId ?? undefined,
    corpId: optionalString(row.config.corpId),
    corpSecret: optionalString(row.config.corpSecret),
    callbackToken: optionalString(row.config.callbackToken),
    encodingAesKey: optionalString(row.config.encodingAesKey),
    openKfId: optionalString(row.config.openKfId),
    apiBaseUrl: optionalString(row.config.apiBaseUrl),
    sendTimeoutMs: optionalNumber(row.config.sendTimeoutMs)
  };
}

function parseKfEvent(xml: string): DecryptedKfEvent {
  return {
    token: readXmlValue(xml, "Token"),
    openKfId: readXmlValue(xml, "OpenKfId")
  };
}

function readXmlValue(xml: string, tagName: string): string | undefined {
  const pattern = new RegExp(`<${tagName}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tagName}>`);
  const match = pattern.exec(xml);
  return match?.[1];
}

function stringQuery(query: Record<string, unknown> | undefined, name: string): string | undefined {
  const value = query?.[name];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function parseExternalConversationId(value: string): { openKfId?: string; externalUserId?: string } {
  const index = value.indexOf(":");

  if (index <= 0) {
    return { externalUserId: value };
  }

  return { openKfId: value.slice(0, index), externalUserId: value.slice(index + 1) };
}

function safeMsgId(value: string): string {
  return value.replace(/[^0-9A-Za-z_-]/g, "").slice(0, 32) || undefinedMsgId();
}

function undefinedMsgId(): string {
  return `msg_${Date.now().toString(36)}`.slice(0, 32);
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
