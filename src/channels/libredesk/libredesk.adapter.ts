import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { ChannelAdapter } from "../adapter.js";
import { ChannelType, type NormalizedIncomingMessage, type OutboundMessage } from "../../types/channel.js";
import type { TenantChannelConfig, TenantConfigStore } from "../../tenant/tenant-config-store.js";

type LibredeskIntegrationConfig = {
  tenantId: string;
  inboxId: string | undefined;
  webhookSecret: string | undefined;
  apiBaseUrl: string | undefined;
  apiKey: string | undefined;
  apiSecret: string | undefined;
  sendTimeoutMs?: number | undefined;
};

type LibredeskRequest = {
  tenantId?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  rawBody?: Buffer | string;
  log?: WebhookDebugLogger;
};

type WebhookDebugLogger = {
  info(payload: Record<string, unknown>, message: string): void;
  warn(payload: Record<string, unknown>, message: string): void;
};

const libredeskMessageSchema = z.object({
  event: z.string().optional(),
  message: z.object({
    uuid: z.string().min(1),
    text_content: z.string().min(1),
    sender_type: z.string().optional(),
    conversation: z.object({ uuid: z.string().min(1) }).optional(),
    contact: z.object({ external_user_id: z.string().min(1).optional(), uuid: z.string().min(1).optional() }).optional()
  }),
  inbox: z.object({ id: z.union([z.string(), z.number()]).optional() }).optional()
});

const libredeskPayloadMessageSchema = z.object({
  event: z.string().optional(),
  payload: z.object({
    uuid: z.string().min(1),
    conversation_uuid: z.string().min(1),
    text_content: z.string().min(1).optional(),
    content: z.string().min(1).optional(),
    sender_type: z.string().optional(),
    sender_id: z.union([z.string(), z.number()]).optional(),
    author: z.object({
      id: z.union([z.string(), z.number()]).optional(),
      type: z.string().optional()
    }).optional()
  })
});

const libredeskTenantSchema = z.object({
  inbox: z.object({ id: z.union([z.string(), z.number()]).optional() }).optional()
}).passthrough();

export class LibredeskAdapter implements ChannelAdapter {
  public readonly channel = ChannelType.Libredesk;
  private readonly configsByTenant = new Map<string, LibredeskIntegrationConfig>();
  private readonly tenantByInbox = new Map<string, string>();

  public constructor(
    configs: LibredeskIntegrationConfig[] = [],
    private readonly tenantConfigStore?: TenantConfigStore
  ) {
    for (const config of configs) {
      this.configsByTenant.set(config.tenantId, config);

      if (config.inboxId !== undefined) {
        this.tenantByInbox.set(config.inboxId, config.tenantId);
      }
    }
  }

  public async verify(request: unknown): Promise<{ tenantId: string } | null> {
    const parsedRequest = request as LibredeskRequest;
    const tenantIdFromRoute = parsedRequest.tenantId;
    const tenantIdFromHeader = this.readHeader(parsedRequest, "x-libredesk-tenant-id");
    const tenantIdFromBody = this.resolveTenantFromBody(parsedRequest.body);
    const inboxId = this.resolveInboxIdFromBody(parsedRequest.body);
    const tenantId = tenantIdFromRoute ?? tenantIdFromHeader ?? tenantIdFromBody;
    const config = await this.resolveConfig({ tenantId, externalTenantId: tenantIdFromHeader, inboxId });

    this.debug(parsedRequest, "libredesk verify started", {
      rawBodyLength: this.rawBodyLength(parsedRequest.rawBody),
      tenantIdFromRoute,
      tenantIdFromBody,
      externalTenantIdFromHeader: tenantIdFromHeader,
      inboxId,
      resolvedTenantId: config?.tenantId ?? tenantId,
      knownTenantIds: [...this.configsByTenant.keys()],
      knownInboxIds: [...this.tenantByInbox.keys()]
    });

    if (config === undefined || config.tenantId.trim().length === 0) {
      this.warn(parsedRequest, "libredesk verify rejected: tenant not resolved", {
        tenantIdFromRoute,
        tenantIdFromHeader,
        tenantIdFromBody,
        inboxId
      });
      return null;
    }

    if (config === undefined || config.webhookSecret === undefined || config.webhookSecret.length === 0) {
      this.warn(parsedRequest, "libredesk verify rejected: tenant config or webhook secret missing", {
        tenantId: config?.tenantId ?? tenantId,
        inboxId
      });
      return null;
    }

    const signature = this.readHeader(parsedRequest, "x-libredesk-signature");
    const payload = parsedRequest.rawBody;

    this.debug(parsedRequest, "libredesk verify signature checked", {
      tenantId: config.tenantId,
      hasSignatureHeader: signature !== undefined,
      rawBodyLength: this.rawBodyLength(payload)
    });

    if (signature === undefined || payload === undefined || !this.isValidSignature(payload, signature, config.webhookSecret)) {
      this.warn(parsedRequest, "libredesk verify rejected: signature mismatch", {
        tenantId: config.tenantId,
        hasSignatureHeader: signature !== undefined,
        rawBodyLength: this.rawBodyLength(payload)
      });
      return null;
    }

    this.debug(parsedRequest, "libredesk verify accepted", { tenantId: config.tenantId });
    return { tenantId: config.tenantId };
  }

  public async normalize(tenantId: string, payload: unknown): Promise<NormalizedIncomingMessage[]> {
    const currentPayload = this.normalizeCurrentPayload(tenantId, payload);

    if (currentPayload !== null) {
      return [currentPayload];
    }

    const parsed = libredeskMessageSchema.safeParse(payload);

    if (!parsed.success || parsed.data.event !== "message.created" || parsed.data.message.sender_type !== "contact") {
      return [];
    }

    const conversationId = parsed.data.message.conversation?.uuid ?? parsed.data.message.uuid;
    const externalUserId = parsed.data.message.contact?.external_user_id ?? parsed.data.message.contact?.uuid ?? conversationId;

    return [{
      tenantId,
      channel: ChannelType.Libredesk,
      userId: externalUserId,
      sessionId: conversationId,
      messageId: parsed.data.message.uuid,
      text: parsed.data.message.text_content,
      raw: payload,
      metadata: {
        externalConversationId: conversationId,
        inboxId: parsed.data.inbox?.id
      }
    }];
  }

  private normalizeCurrentPayload(tenantId: string, payload: unknown): NormalizedIncomingMessage | null {
    const parsed = libredeskPayloadMessageSchema.safeParse(payload);

    if (!parsed.success || parsed.data.event !== "message.created" || parsed.data.payload.sender_type !== "contact") {
      return null;
    }

    const text = parsed.data.payload.text_content ?? parsed.data.payload.content;

    if (text === undefined) {
      return null;
    }

    const userId = parsed.data.payload.author?.id ?? parsed.data.payload.sender_id ?? parsed.data.payload.conversation_uuid;

    return {
      tenantId,
      channel: ChannelType.Libredesk,
      userId: String(userId),
      sessionId: parsed.data.payload.conversation_uuid,
      messageId: parsed.data.payload.uuid,
      text,
      raw: payload,
      metadata: {
        externalConversationId: parsed.data.payload.conversation_uuid,
        senderId: parsed.data.payload.sender_id,
        authorId: parsed.data.payload.author?.id,
        authorType: parsed.data.payload.author?.type
      }
    };
  }

  public async send(message: OutboundMessage): Promise<void> {
    const config = await this.resolveConfig({ tenantId: message.tenantId });

    if (config?.apiBaseUrl === undefined || config.apiKey === undefined || config.apiSecret === undefined) {
      throw new Error(`Libredesk integration is not configured for tenant: ${message.tenantId}`);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.sendTimeoutMs ?? 10_000);
    timeout.unref?.();

    try {
      const url = `${config.apiBaseUrl}/api/v1/conversations/${message.externalConversationId}/messages`;
      const requestBody = {
        attachments: [],
        message: message.content,
        private: false,
        sender_type: "agent"
      };

      console.log("[LibredeskAdapter] send request", {
        tenantId: message.tenantId,
        url,
        body: requestBody
      });

      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Basic ${Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString("base64")}`
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });

      if (!response.ok) {
        const responseBody = await response.text();
        console.error("[LibredeskAdapter] send failed", {
          tenantId: message.tenantId,
          url,
          status: response.status,
          responseBody
        });
        throw new Error(`Libredesk send failed: ${response.status} ${responseBody.slice(0, 200)}`);
      }

      const responseBody = await response.text();
      console.log("[LibredeskAdapter] send success", {
        tenantId: message.tenantId,
        url,
        status: response.status,
        responseBody: responseBody.slice(0, 500)
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  private resolveTenantFromBody(payload: unknown): string | undefined {
    const inboxId = this.resolveInboxIdFromBody(payload);

    if (inboxId === undefined) {
      return undefined;
    }

    return this.tenantByInbox.get(inboxId);
  }

  private resolveInboxIdFromBody(payload: unknown): string | undefined {
    const parsed = libredeskTenantSchema.safeParse(payload);
    return parsed.success && parsed.data.inbox?.id !== undefined ? String(parsed.data.inbox.id) : undefined;
  }

  private async resolveConfig(input: {
    tenantId?: string | undefined;
    externalTenantId?: string | undefined;
    inboxId?: string | undefined;
  }): Promise<LibredeskIntegrationConfig | undefined> {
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
    inboxId?: string | undefined;
  }): Promise<TenantChannelConfig | undefined> {
    if (this.tenantConfigStore === undefined) {
      return undefined;
    }

    if (input.tenantId !== undefined) {
      const byTenant = await this.tenantConfigStore.getChannelConfig({
        tenantId: input.tenantId,
        inboxId: input.inboxId,
        channel: ChannelType.Libredesk
      });

      if (byTenant !== undefined) {
        return byTenant;
      }
    }

    if (input.externalTenantId !== undefined) {
      const byExternalTenant = await this.tenantConfigStore.getChannelConfig({
        externalTenantId: input.externalTenantId,
        inboxId: input.inboxId,
        channel: ChannelType.Libredesk
      });

      if (byExternalTenant !== undefined) {
        return byExternalTenant;
      }
    }

    if (input.tenantId !== undefined || input.externalTenantId !== undefined) {
      return undefined;
    }

    if (input.inboxId !== undefined) {
      return this.tenantConfigStore.getChannelConfig({
        inboxId: input.inboxId,
        channel: ChannelType.Libredesk
      });
    }

    return undefined;
  }

  private readHeader(request: LibredeskRequest, name: string): string | undefined {
    const value = request.headers?.[name] ?? request.headers?.[name.toLowerCase()];

    if (Array.isArray(value)) {
      return value[0];
    }

    return value;
  }

  private isValidSignature(payload: Buffer | string, signature: string, secret: string): boolean {
    const expected = this.createSignature(payload, secret);
    const actual = signature.replace(/^sha256=/, "");

    if (!/^[\da-f]{64}$/i.test(actual)) {
      return false;
    }

    const expectedBuffer = Buffer.from(expected, "hex");
    const actualBuffer = Buffer.from(actual, "hex");

    return expectedBuffer.length === actualBuffer.length && timingSafeEqual(expectedBuffer, actualBuffer);
  }

  private createSignature(payload: Buffer | string, secret: string): string {
    return createHmac("sha256", secret).update(payload).digest("hex");
  }

  private rawBodyLength(payload: Buffer | string | undefined): number {
    if (payload === undefined) {
      return 0;
    }

    return Buffer.isBuffer(payload) ? payload.length : Buffer.byteLength(payload);
  }

  private debug(request: LibredeskRequest, message: string, payload: Record<string, unknown>): void {
    request.log?.info(payload, message);
  }

  private warn(request: LibredeskRequest, message: string, payload: Record<string, unknown>): void {
    request.log?.warn(payload, message);
  }
}

function mapTenantChannelConfig(row: TenantChannelConfig): LibredeskIntegrationConfig {
  return {
    tenantId: row.tenantId,
    inboxId: row.inboxId ?? undefined,
    webhookSecret: optionalString(row.config.webhookSecret),
    apiBaseUrl: optionalString(row.config.apiBaseUrl),
    apiKey: optionalString(row.config.apiKey),
    apiSecret: optionalString(row.config.apiSecret),
    sendTimeoutMs: optionalNumber(row.config.sendTimeoutMs)
  };
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}
