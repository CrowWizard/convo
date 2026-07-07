import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { ChannelAdapter } from "../adapter.js";
import { ChannelType, type NormalizedIncomingMessage, type OutboundMessage } from "../../types/channel.js";
import type { TenantChannelConfig, TenantConfigStore } from "../../tenant/tenant-config-store.js";

type OmnipulseIntegrationConfig = {
  tenantId: string;
  webhookSecret: string | undefined;
  apiBaseUrl: string | undefined;
  apiSecret: string | undefined;
  sendTimeoutMs?: number | undefined;
};

type OmnipulseRequest = {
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

const omnipulseIncomingSchema = z.object({
  event: z.string().min(1),
  timestamp: z.string().optional(),
  payload: z.object({
    message_id: z.union([z.string(), z.number()]),
    session_id: z.union([z.string(), z.number()]),
    chat_id: z.string().min(1),
    direction: z.string().optional(),
    type: z.string().optional(),
    subtype: z.string().optional(),
    text: z.string().nullable().optional(),
    content: z.string().nullable().optional(),
    body: z.string().nullable().optional(),
    sender_id: z.string().nullable().optional(),
    sent_at: z.string().nullable().optional()
  }).passthrough()
});

export class OmnipulseAdapter implements ChannelAdapter {
  public readonly channel = ChannelType.Omnipulse;
  private readonly configsByTenant = new Map<string, OmnipulseIntegrationConfig>();

  public constructor(
    configs: OmnipulseIntegrationConfig[] = [],
    private readonly tenantConfigStore?: TenantConfigStore
  ) {
    for (const config of configs) {
      this.configsByTenant.set(config.tenantId, config);
    }
  }

  public async verify(request: unknown): Promise<{ tenantId: string } | null> {
    const parsedRequest = request as OmnipulseRequest;
    const tenantId = parsedRequest.tenantId;
    const config = await this.resolveConfig({ tenantId });

    this.debug(parsedRequest, "omnipulse verify started", {
      rawBodyLength: this.rawBodyLength(parsedRequest.rawBody),
      tenantIdFromRoute: tenantId,
      resolvedTenantId: config?.tenantId ?? tenantId,
      knownTenantIds: [...this.configsByTenant.keys()]
    });

    if (config === undefined || config.tenantId.trim().length === 0) {
      this.warn(parsedRequest, "omnipulse verify rejected: tenant not resolved", { tenantIdFromRoute: tenantId });
      return null;
    }

    if (config.webhookSecret === undefined || config.webhookSecret.length === 0) {
      this.warn(parsedRequest, "omnipulse verify rejected: webhook secret missing", { tenantId: config.tenantId });
      return null;
    }

    const signature = this.readHeader(parsedRequest, "x-omnipulse-signature");
    const payload = parsedRequest.rawBody;

    if (signature === undefined || payload === undefined || !this.isValidSignature(payload, signature, config.webhookSecret)) {
      this.warn(parsedRequest, "omnipulse verify rejected: signature mismatch", {
        tenantId: config.tenantId,
        hasSignatureHeader: signature !== undefined,
        rawBodyLength: this.rawBodyLength(payload)
      });
      return null;
    }

    this.debug(parsedRequest, "omnipulse verify accepted", { tenantId: config.tenantId });
    return { tenantId: config.tenantId };
  }

  public async normalize(tenantId: string, payload: unknown): Promise<NormalizedIncomingMessage[]> {
    const parsed = omnipulseIncomingSchema.safeParse(payload);

    if (!parsed.success) {
      console.warn("[OmnipulseAdapter] normalize skipped: invalid payload shape", {
        tenantId,
        errors: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }))
      });
      return [];
    }

    if (parsed.data.event !== "message.incoming") {
      console.warn("[OmnipulseAdapter] normalize skipped: unsupported event", {
        tenantId,
        event: parsed.data.event
      });
      return [];
    }

    const text = firstNonEmptyString(parsed.data.payload.text, parsed.data.payload.content, parsed.data.payload.body);

    if (text === undefined) {
      console.warn("[OmnipulseAdapter] normalize skipped: text missing", {
        tenantId,
        messageId: String(parsed.data.payload.message_id),
        sessionId: String(parsed.data.payload.session_id),
        chatId: parsed.data.payload.chat_id,
        payloadKeys: Object.keys(parsed.data.payload)
      });
      return [];
    }

    const sessionId = String(parsed.data.payload.session_id);
    const messageId = String(parsed.data.payload.message_id);
    const senderId = firstNonEmptyString(parsed.data.payload.sender_id) ?? parsed.data.payload.chat_id;

    return [{
      tenantId,
      channel: ChannelType.Omnipulse,
      userId: senderId,
      sessionId: `${sessionId}:${parsed.data.payload.chat_id}`,
      messageId,
      text,
      raw: payload,
      metadata: {
        externalConversationId: `${sessionId}:${parsed.data.payload.chat_id}`,
        omnipulseSessionId: sessionId,
        chatId: parsed.data.payload.chat_id,
        senderId,
        sentAt: parsed.data.payload.sent_at
      }
    }];
  }

  public async send(message: OutboundMessage): Promise<void> {
    const config = await this.resolveConfig({ tenantId: message.tenantId });

    if (config?.apiBaseUrl === undefined || config.apiSecret === undefined) {
      throw new Error(`OmniPulse integration is not configured for tenant: ${message.tenantId}`);
    }

    const ids = parseExternalConversationId(message.externalConversationId);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.sendTimeoutMs ?? 10_000);
    timeout.unref?.();

    try {
      const url = `${config.apiBaseUrl}/v1/sessions/${encodeURIComponent(ids.sessionId)}/messages/text`;
      const requestBody = { chat_id: ids.chatId, text: message.content };

      console.log("[OmnipulseAdapter] send request", {
        tenantId: message.tenantId,
        url,
        body: requestBody
      });

      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.apiSecret}`
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });

      if (response.status !== 202) {
        const responseBody = await response.text();
        console.error("[OmnipulseAdapter] send failed", {
          tenantId: message.tenantId,
          url,
          status: response.status,
          responseBody
        });
        throw new Error(`OmniPulse send failed: ${response.status} ${responseBody.slice(0, 200)}`);
      }

      const responseBody = await response.text();
      console.log("[OmnipulseAdapter] send success", {
        tenantId: message.tenantId,
        url,
        status: response.status,
        responseBody: responseBody.slice(0, 500)
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  private async resolveConfig(input: { tenantId?: string | undefined }): Promise<OmnipulseIntegrationConfig | undefined> {
    if (input.tenantId !== undefined) {
      const staticConfig = this.configsByTenant.get(input.tenantId);

      if (staticConfig !== undefined) {
        return staticConfig;
      }
    }

    if (this.tenantConfigStore === undefined || input.tenantId === undefined) {
      return undefined;
    }

    const dbConfig = await this.tenantConfigStore.getChannelConfig({
      tenantId: input.tenantId,
      channel: ChannelType.Omnipulse
    });

    return dbConfig === undefined ? undefined : mapTenantChannelConfig(dbConfig);
  }

  private readHeader(request: OmnipulseRequest, name: string): string | undefined {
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

  private debug(request: OmnipulseRequest, message: string, payload: Record<string, unknown>): void {
    request.log?.info(payload, message);
  }

  private warn(request: OmnipulseRequest, message: string, payload: Record<string, unknown>): void {
    request.log?.warn(payload, message);
  }
}

function parseExternalConversationId(value: string): { sessionId: string; chatId: string } {
  const index = value.indexOf(":");

  if (index <= 0 || index === value.length - 1) {
    throw new Error("OmniPulse externalConversationId must be session_id:chat_id");
  }

  return { sessionId: value.slice(0, index), chatId: value.slice(index + 1) };
}

function mapTenantChannelConfig(row: TenantChannelConfig): OmnipulseIntegrationConfig {
  return {
    tenantId: row.tenantId,
    webhookSecret: optionalString(row.config.webhookSecret),
    apiBaseUrl: optionalString(row.config.apiBaseUrl),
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

function firstNonEmptyString(...values: Array<string | null | undefined>): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }

  return undefined;
}
