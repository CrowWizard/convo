import { and, eq } from "drizzle-orm";
import { tenantChannelConfigs } from "../../db/schema/index.js";
import type { AppDatabase } from "../../db/drizzle.js";
import type { IncomingMessageQueue } from "../../queue/message-queue.js";
import { ChannelType } from "../../types/channel.js";
import { FeishuAdapter } from "./feishu.adapter.js";

export type FeishuWsStatus = {
  tenantId: string;
  appId?: string;
  mode: "webhook" | "websocket";
  connected: boolean;
  startedAt?: string;
  lastConnectedAt?: string;
  lastEventAt?: string;
  lastError?: string;
};

export type FeishuWsVerifyInput = {
  tenantId: string;
  status: "active" | "inactive";
  mode: "webhook" | "websocket";
  appId?: string;
  appSecret?: string;
  apiBaseUrl?: string;
};

export type FeishuWsVerifyResult = {
  tenantId: string;
  mode: "webhook" | "websocket";
  connected: boolean;
  code?: string;
  message?: string;
  appId?: string;
  domain?: string;
  sdkState?: string;
  lastConnectedAt?: string;
};

type FeishuWsClient = {
  start(input: { eventDispatcher: unknown }): unknown;
  stop?: () => unknown;
  close?: () => unknown;
  getConnectionStatus?: () => { state?: string; lastConnectTime?: number };
};

type FeishuSdk = {
  WSClient: new (config: Record<string, unknown>) => FeishuWsClient;
  EventDispatcher: new (config: Record<string, unknown>) => { register(handlers: Record<string, (data: unknown) => Promise<void>>): unknown };
  LoggerLevel?: Record<string, unknown>;
  Domain?: Record<string, unknown>;
};

type FeishuWsClientFactory = (config: Record<string, unknown>) => Promise<FeishuWsClient> | FeishuWsClient;
type FeishuEventDispatcherFactory = (handler: (data: unknown) => Promise<void>) => Promise<unknown> | unknown;

type FeishuWsManagerOptions = {
  db: AppDatabase;
  queue: IncomingMessageQueue;
  refreshIntervalMs?: number;
  clientFactory?: FeishuWsClientFactory;
  eventDispatcherFactory?: FeishuEventDispatcherFactory;
};

type FeishuWsConfig = {
  tenantId: string;
  appId: string;
  appSecret: string;
  apiBaseUrl?: string;
};

type ClientEntry = {
  signature: string;
  client: FeishuWsClient;
  status: FeishuWsStatus;
};

export class FeishuWsClientManager {
  private readonly clients = new Map<string, ClientEntry>();
  private readonly manuallyDisconnectedTenants = new Set<string>();
  private readonly adapter = new FeishuAdapter();
  private refreshTimer: NodeJS.Timeout | undefined;
  private started = false;

  public constructor(private readonly options: FeishuWsManagerOptions) {}

  public async start(): Promise<void> {
    if (this.started) {
      console.log("[FeishuWsClientManager] start skipped: already started");
      return;
    }

    console.log("[FeishuWsClientManager] starting");
    this.started = true;
    await this.refresh();

    const refreshIntervalMs = this.options.refreshIntervalMs ?? 30_000;
    this.refreshTimer = setInterval(() => {
      void this.refresh().catch((error) => console.error("[FeishuWsClientManager] refresh failed", error));
    }, refreshIntervalMs);
    this.refreshTimer.unref?.();
  }

  public async close(): Promise<void> {
    console.log("[FeishuWsClientManager] closing", { clients: this.clients.size });
    this.started = false;

    if (this.refreshTimer !== undefined) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = undefined;
    }

    await Promise.all([...this.clients.values()].map((entry) => this.closeClient(entry.client)));
    this.clients.clear();
  }

  public async verifyConnection(input: FeishuWsVerifyInput): Promise<FeishuWsVerifyResult> {
    const validation = validateVerifyInput(input);

    if (validation !== undefined) {
      console.log("[FeishuWsClientManager] verify rejected", {
        tenantId: input.tenantId,
        appId: input.appId,
        code: validation.code,
        message: validation.message
      });
      return validation;
    }

    const appId = input.appId?.trim() ?? "";
    const appSecret = input.appSecret?.trim() ?? "";
    const domain = normalizeFeishuDomain(input.apiBaseUrl);
    const startedAt = Date.now();
    let client: FeishuWsClient | undefined;

    try {
      const result = await new Promise<FeishuWsVerifyResult>((resolve) => {
        let finished = false;
        const timeout = setTimeout(() => {
          const sdkState = client?.getConnectionStatus?.().state;
          finish(compactVerifyResult({
            tenantId: input.tenantId,
            mode: input.mode,
            connected: false,
            code: "connect_timeout",
            message: "飞书长连接验证超时，请检查 App ID/App Secret、应用是否启用长连接订阅，以及服务器是否能访问飞书开放平台。",
            appId,
            domain: domain ?? "sdk_default",
            sdkState
          }));
        }, 8_000);
        timeout.unref?.();

        const finish = (result: FeishuWsVerifyResult) => {
          if (finished) {
            return;
          }

          finished = true;
          clearTimeout(timeout);
          resolve(result);
        };

        void this.createClient({
          appId,
          appSecret,
          ...(domain === undefined ? {} : { domain }),
          onReady: () => finish({
            tenantId: input.tenantId,
            mode: input.mode,
            connected: true,
            code: "connected",
            message: "飞书长连接验证成功。",
            appId,
            domain: domain ?? "sdk_default",
            sdkState: "connected",
            lastConnectedAt: new Date().toISOString()
          }),
          onError: (error: unknown) => finish(compactVerifyResult({
            tenantId: input.tenantId,
            mode: input.mode,
            connected: false,
            code: "connect_error",
            message: error instanceof Error ? error.message : String(error),
            appId,
            domain: domain ?? "sdk_default",
            sdkState: client?.getConnectionStatus?.().state
          }))
        }).then(async (createdClient) => {
          client = createdClient;
          const dispatcher = await this.createEventDispatcher(async () => undefined);
          await createdClient.start({ eventDispatcher: dispatcher });
        }).catch((error: unknown) => finish({
          tenantId: input.tenantId,
          mode: input.mode,
          connected: false,
          code: "start_failed",
          message: error instanceof Error ? error.message : String(error),
          appId,
          domain: domain ?? "sdk_default"
        }));
      });

      console.log("[FeishuWsClientManager] verify finished", {
        tenantId: input.tenantId,
        appId,
        connected: result.connected,
        code: result.code,
        domain: result.domain,
        sdkState: result.sdkState,
        elapsedMs: Date.now() - startedAt
      });
      return result;
    } finally {
      if (client !== undefined) {
        await this.closeClient(client);
      }
    }
  }

  public async connectConnection(input: FeishuWsVerifyInput): Promise<FeishuWsVerifyResult> {
    const validation = validateVerifyInput(input);

    if (validation !== undefined) {
      console.log("[FeishuWsClientManager] connect rejected", {
        tenantId: input.tenantId,
        appId: input.appId,
        code: validation.code,
        message: validation.message
      });
      return validation;
    }

    const appId = input.appId?.trim() ?? "";
    const appSecret = input.appSecret?.trim() ?? "";
    const domain = normalizeFeishuDomain(input.apiBaseUrl);
    const config = domain === undefined
      ? { tenantId: input.tenantId, appId, appSecret }
      : { tenantId: input.tenantId, appId, appSecret, apiBaseUrl: domain };
    const signature = this.signatureFor(config);
    const current = this.clients.get(input.tenantId);

    if (current !== undefined) {
      await this.closeClient(current.client);
      this.clients.delete(input.tenantId);
    }

    this.manuallyDisconnectedTenants.delete(input.tenantId);
    await this.startClient(config, signature);
    const status = await this.waitForConnection(input.tenantId, 8_000);

    return compactVerifyResult({
      tenantId: input.tenantId,
      mode: input.mode,
      connected: status.connected,
      code: status.connected ? "connected" : status.lastError ?? "connect_timeout",
      message: status.connected ? "飞书长连接已连接。" : formatConnectFailure(status.lastError),
      appId,
      domain: config.apiBaseUrl ?? "sdk_default",
      lastConnectedAt: status.lastConnectedAt
    });
  }

  public async disconnect(tenantId: string): Promise<FeishuWsStatus> {
    this.manuallyDisconnectedTenants.add(tenantId);
    const entry = this.clients.get(tenantId);

    if (entry !== undefined) {
      await this.closeClient(entry.client);
      this.clients.delete(tenantId);
    }

    console.log("[FeishuWsClientManager] client manually disconnected", { tenantId, appId: entry?.status.appId });
    return { tenantId, mode: "websocket", connected: false, lastError: "manual_disconnect" };
  }

  public status(tenantId: string): FeishuWsStatus {
    const entry = this.clients.get(tenantId);

    if (entry !== undefined) {
      const sdkStatus = entry.client.getConnectionStatus?.();
      const connected = sdkStatus?.state === "connected" || entry.status.connected;
      const status = { ...entry.status, connected };
      const lastConnectedAt = sdkStatus?.lastConnectTime === undefined
        ? entry.status.lastConnectedAt
        : new Date(sdkStatus.lastConnectTime).toISOString();

      if (lastConnectedAt !== undefined) {
        status.lastConnectedAt = lastConnectedAt;
      }

      console.log("[FeishuWsClientManager] status", {
        tenantId,
        appId: entry.status.appId,
        connected: status.connected,
        sdkState: sdkStatus?.state,
        lastConnectedAt: status.lastConnectedAt,
        lastEventAt: status.lastEventAt,
        lastError: status.lastError
      });

      return status;
    }

    if (this.manuallyDisconnectedTenants.has(tenantId)) {
      console.log("[FeishuWsClientManager] status manually disconnected", { tenantId });
      return { tenantId, mode: "websocket", connected: false, lastError: "manual_disconnect" };
    }

    console.log("[FeishuWsClientManager] status missing client", { tenantId });
    return { tenantId, mode: "webhook", connected: false };
  }

  private async waitForConnection(tenantId: string, timeoutMs: number): Promise<FeishuWsStatus> {
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMs) {
      const status = this.status(tenantId);

      if (status.connected || status.lastError !== undefined) {
        return status;
      }

      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    const status = this.status(tenantId);
    return { ...status, connected: false, lastError: status.lastError ?? "connect_timeout" };
  }

  private signatureFor(config: FeishuWsConfig): string {
    return `${config.appId}:${config.appSecret}:${config.apiBaseUrl ?? ""}`;
  }

  public async refresh(): Promise<void> {
    console.log("[FeishuWsClientManager] refresh started");
    const configs = (await this.loadActiveWebsocketConfigs())
      .filter((config) => !this.manuallyDisconnectedTenants.has(config.tenantId));
    const nextTenantIds = new Set(configs.map((config) => config.tenantId));
    console.log("[FeishuWsClientManager] refresh loaded configs", {
      websocketConfigs: configs.length,
      activeClients: this.clients.size,
      tenants: configs.map((config) => config.tenantId)
    });

    for (const [tenantId, entry] of this.clients) {
      if (!nextTenantIds.has(tenantId)) {
        console.log("[FeishuWsClientManager] closing stale client", { tenantId, appId: entry.status.appId });
        await this.closeClient(entry.client);
        this.clients.delete(tenantId);
      }
    }

    for (const config of configs) {
      const signature = this.signatureFor(config);
      const current = this.clients.get(config.tenantId);

      if (current?.signature === signature) {
        console.log("[FeishuWsClientManager] client unchanged", { tenantId: config.tenantId, appId: config.appId });
        continue;
      }

      if (current !== undefined) {
        console.log("[FeishuWsClientManager] replacing client", { tenantId: config.tenantId, appId: config.appId });
        await this.closeClient(current.client);
      }

      await this.startClient(config, signature);
    }
  }

  private async loadActiveWebsocketConfigs(): Promise<FeishuWsConfig[]> {
    const rows = await this.options.db.select().from(tenantChannelConfigs).where(and(
      eq(tenantChannelConfigs.channel, ChannelType.Feishu),
      eq(tenantChannelConfigs.status, "active")
    ));
    const configs: FeishuWsConfig[] = [];
    console.log("[FeishuWsClientManager] active feishu rows loaded", { rows: rows.length });

    for (const row of rows) {
      const config = toRecord(row.config);

      if (config.mode !== "websocket") {
        console.log("[FeishuWsClientManager] config skipped: mode is not websocket", {
          tenantId: row.tenantId,
          mode: config.mode ?? "webhook"
        });
        continue;
      }

      if (typeof config.appId !== "string" || typeof config.appSecret !== "string") {
        console.log("[FeishuWsClientManager] config skipped: missing app credentials", {
          tenantId: row.tenantId,
          hasAppId: typeof config.appId === "string" && config.appId.length > 0,
          hasAppSecret: typeof config.appSecret === "string" && config.appSecret.length > 0
        });
        continue;
      }

      const wsConfig: FeishuWsConfig = {
        tenantId: row.tenantId,
        appId: config.appId,
        appSecret: config.appSecret
      };

      if (typeof config.apiBaseUrl === "string") {
        wsConfig.apiBaseUrl = config.apiBaseUrl;
      }

      console.log("[FeishuWsClientManager] websocket config accepted", {
        tenantId: wsConfig.tenantId,
        appId: wsConfig.appId,
        apiBaseUrl: wsConfig.apiBaseUrl ?? "default"
      });
      configs.push(wsConfig);
    }

    return configs;
  }

  private async startClient(config: FeishuWsConfig, signature: string): Promise<void> {
    const status: FeishuWsStatus = {
      tenantId: config.tenantId,
      appId: config.appId,
      mode: "websocket",
      connected: false,
      startedAt: new Date().toISOString()
    };

    try {
      const clientConfig = this.toClientConfig(config, status);
      console.log("[FeishuWsClientManager] starting client", {
        tenantId: config.tenantId,
        appId: config.appId,
        domain: clientConfig.domain ?? "sdk_default"
      });
      const client = await this.createClient(clientConfig);
      const dispatcher = await this.createEventDispatcher(async (data) => {
        await this.handleMessageEvent(config.tenantId, data);
        status.lastEventAt = new Date().toISOString();
      });

      await client.start({ eventDispatcher: dispatcher });
      console.log("[FeishuWsClientManager] client start invoked", {
        tenantId: config.tenantId,
        appId: config.appId,
        sdkState: client.getConnectionStatus?.().state
      });
      this.clients.set(config.tenantId, { signature, client, status });
    } catch (error) {
      status.lastError = error instanceof Error ? error.message : "unknown_feishu_ws_error";
      console.error("[FeishuWsClientManager] client start failed", {
        tenantId: config.tenantId,
        appId: config.appId,
        error: status.lastError
      });
      this.clients.set(config.tenantId, { signature, client: emptyClient(), status });
    }
  }

  private async handleMessageEvent(tenantId: string, data: unknown): Promise<void> {
    const webhookEvent = toFeishuWebhookEvent(data);
    const event = toRecord(webhookEvent.event);
    const sender = toRecord(event.sender);
    const senderId = toRecord(sender.sender_id);
    const message = toRecord(event.message);
    const messages = await this.adapter.normalize(tenantId, webhookEvent);

    console.log("[FeishuWsClientManager] event normalized", {
      tenantId,
      eventId: toRecord(webhookEvent.header).event_id,
      messageId: message.message_id,
      chatId: message.chat_id,
      chatType: message.chat_type,
      openId: senderId.open_id,
      userId: senderId.user_id,
      unionId: senderId.union_id,
      accepted: messages.length,
      messageIds: messages.map((item) => item.messageId)
    });

    for (const message of messages) {
      await this.options.queue.enqueue(message);
      console.log("[FeishuWsClientManager] message enqueued", {
        tenantId,
        messageId: message.messageId,
        sessionId: message.sessionId
      });
    }
  }

  private toClientConfig(config: FeishuWsConfig, status: FeishuWsStatus): Record<string, unknown> {
    const clientConfig: Record<string, unknown> = {
      appId: config.appId,
      appSecret: config.appSecret,
      onReady: () => {
        status.connected = true;
        status.lastConnectedAt = new Date().toISOString();
        delete status.lastError;
        console.log("[FeishuWsClientManager] client ready", {
          tenantId: config.tenantId,
          appId: config.appId,
          lastConnectedAt: status.lastConnectedAt
        });
      },
      onError: (error: unknown) => {
        status.connected = false;
        status.lastError = error instanceof Error ? error.message : String(error);
        console.error("[FeishuWsClientManager] client error", {
          tenantId: config.tenantId,
          appId: config.appId,
          error: status.lastError
        });
      }
    };
    const domain = normalizeFeishuDomain(config.apiBaseUrl);

    if (domain !== undefined) {
      clientConfig.domain = domain;
    }

    return clientConfig;
  }

  private async createClient(config: Record<string, unknown>): Promise<FeishuWsClient> {
    if (this.options.clientFactory !== undefined) {
      return this.options.clientFactory(config);
    }

    const sdk = await importFeishuSdk();
    const loggerLevel = sdk.LoggerLevel?.info ?? sdk.LoggerLevel?.INFO;
    return new sdk.WSClient(loggerLevel === undefined ? config : { ...config, loggerLevel });
  }

  private async createEventDispatcher(handler: (data: unknown) => Promise<void>): Promise<unknown> {
    if (this.options.eventDispatcherFactory !== undefined) {
      return this.options.eventDispatcherFactory(handler);
    }

    const sdk = await importFeishuSdk();
    return new sdk.EventDispatcher({}).register({ "im.message.receive_v1": handler });
  }

  private async closeClient(client: FeishuWsClient): Promise<void> {
    const stop = client.stop ?? client.close;

    if (stop !== undefined) {
      await stop.call(client);
    }
  }
}

async function importFeishuSdk(): Promise<FeishuSdk> {
  return await import("@larksuiteoapi/node-sdk") as unknown as FeishuSdk;
}

function toFeishuWebhookEvent(data: unknown): Record<string, unknown> {
  const event = toRecord(data);
  const sender = toRecord(event.sender);
  const message = toRecord(event.message);
  const tenantKey = typeof sender.tenant_key === "string" ? sender.tenant_key : undefined;
  const eventId = typeof event.event_id === "string" ? event.event_id : undefined;
  const messageId = typeof message.message_id === "string" ? message.message_id : "feishu-ws-message";

  return {
    schema: "2.0",
    header: {
      event_id: eventId ?? messageId,
      event_type: "im.message.receive_v1",
      tenant_key: tenantKey
    },
    event
  };
}

function formatConnectFailure(lastError: string | undefined): string {
  if (lastError === "connect_timeout" || lastError === undefined) {
    return "飞书长连接连接超时，请检查 App ID/App Secret、应用长连接订阅配置和服务器公网访问。";
  }

  return lastError;
}

function compactWsConfig(config: FeishuWsConfig & { apiBaseUrl?: string | undefined }): FeishuWsConfig {
  if (config.apiBaseUrl === undefined) {
    const { apiBaseUrl: _apiBaseUrl, ...rest } = config;
    return rest;
  }

  return config as FeishuWsConfig;
}

function compactVerifyResult(
  result: Omit<FeishuWsVerifyResult, "sdkState" | "lastConnectedAt"> & {
    sdkState?: string | undefined;
    lastConnectedAt?: string | undefined;
  }
): FeishuWsVerifyResult {
  const { sdkState, lastConnectedAt, ...rest } = result;
  const compacted: FeishuWsVerifyResult = rest;

  if (sdkState !== undefined) {
    compacted.sdkState = sdkState;
  }

  if (lastConnectedAt !== undefined) {
    compacted.lastConnectedAt = lastConnectedAt;
  }

  return compacted;
}

function validateVerifyInput(input: FeishuWsVerifyInput): FeishuWsVerifyResult | undefined {
  if (input.status !== "active") {
    return {
      tenantId: input.tenantId,
      mode: input.mode,
      connected: false,
      code: "channel_inactive",
      message: "启用状态不是启用，请先选择启用后再验证。"
    };
  }

  if (input.mode !== "websocket") {
    return {
      tenantId: input.tenantId,
      mode: input.mode,
      connected: false,
      code: "mode_not_websocket",
      message: "接入模式不是长连接，请先选择长连接后再验证。"
    };
  }

  if (input.appId === undefined || input.appId.trim().length === 0) {
    return {
      tenantId: input.tenantId,
      mode: input.mode,
      connected: false,
      code: "missing_app_id",
      message: "App ID 不能为空，请填写飞书开放平台自建应用的 App ID。"
    };
  }

  if (!/^cli_[0-9a-fA-F]{16}$/.test(input.appId.trim())) {
    return {
      tenantId: input.tenantId,
      mode: input.mode,
      connected: false,
      code: "invalid_app_id",
      message: "App ID 格式不正确，飞书自建应用 App ID 应类似 cli_xxxxxxxxxxxxxxxx，不能填写邮箱或账号。",
      appId: input.appId
    };
  }

  if (input.appSecret === undefined || input.appSecret.trim().length === 0) {
    return {
      tenantId: input.tenantId,
      mode: input.mode,
      connected: false,
      code: "missing_app_secret",
      message: "App Secret 不能为空。由于密钥不会回显，验证连接时需要重新输入当前 App Secret。",
      appId: input.appId
    };
  }

  return undefined;
}

function normalizeFeishuDomain(value: string | undefined): string | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }

  try {
    const url = new URL(value);
    return url.origin;
  } catch {
    return value;
  }
}

function emptyClient(): FeishuWsClient {
  return { start: () => undefined };
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
