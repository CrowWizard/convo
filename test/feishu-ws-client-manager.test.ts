import { describe, expect, it, vi } from "vitest";
import { FeishuWsClientManager } from "../src/channels/feishu/feishu-ws-client-manager.js";
import { ChannelType, type NormalizedIncomingMessage } from "../src/types/channel.js";
import type { AppDatabase } from "../src/db/drizzle.js";

class RecordingIncomingQueue {
  public readonly messages: NormalizedIncomingMessage[] = [];

  public async enqueue(message: NormalizedIncomingMessage): Promise<void> {
    this.messages.push(message);
  }

  public async close(): Promise<void> {}
}

describe("FeishuWsClientManager", () => {
  it("should start websocket client and enqueue normalized text events", async () => {
    const queue = new RecordingIncomingQueue();
    const stop = vi.fn();
    let eventHandler: ((data: unknown) => Promise<void>) | undefined;
    let clientConfig: Record<string, unknown> | undefined;
    const start = vi.fn();
    const manager = new FeishuWsClientManager({
      db: createDb([createChannelRow({ config: { mode: "websocket", appId: "cli_test", appSecret: "secret", apiBaseUrl: "https://open.feishu.cn/open-apis" } })]),
      queue,
      refreshIntervalMs: 60_000,
      clientFactory: (config) => {
        clientConfig = config;
        return { start, stop };
      },
      eventDispatcherFactory: (handler) => {
        eventHandler = handler;
        return { dispatcher: true };
      }
    });

    await manager.start();
    expect(clientConfig?.domain).toBe("https://open.feishu.cn");
    expect(manager.status("tenant-1")).toMatchObject({ connected: false });
    (clientConfig?.onReady as (() => void) | undefined)?.();
    await eventHandler?.(createWsEvent());

    expect(start).toHaveBeenCalledWith({ eventDispatcher: { dispatcher: true } });
    expect(queue.messages).toHaveLength(1);
    expect(queue.messages[0]).toMatchObject({
      tenantId: "tenant-1",
      channel: ChannelType.Feishu,
      userId: "ou_user_1",
      sessionId: "oc_chat_1",
      messageId: "om_msg_1",
      text: "你好",
      metadata: {
        externalConversationId: "oc_chat_1",
        feishuTenantKey: "tenant-key-1",
        eventId: "event-001"
      }
    });
    expect(manager.status("tenant-1")).toMatchObject({
      tenantId: "tenant-1",
      appId: "cli_test",
      mode: "websocket",
      connected: true
    });

    await manager.close();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("should ignore active Feishu configs that are not websocket mode", async () => {
    const queue = new RecordingIncomingQueue();
    const start = vi.fn();
    const manager = new FeishuWsClientManager({
      db: createDb([createChannelRow({ config: { mode: "webhook", appId: "cli_test", appSecret: "secret" } })]),
      queue,
      clientFactory: () => ({ start })
    });

    await manager.start();

    expect(start).not.toHaveBeenCalled();
    expect(manager.status("tenant-1")).toEqual({ tenantId: "tenant-1", mode: "webhook", connected: false });
    await manager.close();
  });

  it("should reject verify when frontend form is not websocket active with valid credentials", async () => {
    const manager = new FeishuWsClientManager({ db: createDb([]), queue: new RecordingIncomingQueue() });

    await expect(manager.verifyConnection({
      tenantId: "tenant-1",
      status: "inactive",
      mode: "websocket",
      appId: "cli_1234567890abcdef",
      appSecret: "secret"
    })).resolves.toMatchObject({ connected: false, code: "channel_inactive" });

    await expect(manager.verifyConnection({
      tenantId: "tenant-1",
      status: "active",
      mode: "webhook",
      appId: "cli_1234567890abcdef",
      appSecret: "secret"
    })).resolves.toMatchObject({ connected: false, code: "mode_not_websocket" });
  });

  it("should reject verify with explicit App ID and App Secret errors", async () => {
    const manager = new FeishuWsClientManager({ db: createDb([]), queue: new RecordingIncomingQueue() });

    await expect(manager.verifyConnection({
      tenantId: "tenant-1",
      status: "active",
      mode: "websocket",
      appId: "admin@example.com",
      appSecret: "secret"
    })).resolves.toMatchObject({ connected: false, code: "invalid_app_id" });

    await expect(manager.verifyConnection({
      tenantId: "tenant-1",
      status: "active",
      mode: "websocket",
      appId: "cli_1234567890abcdef"
    })).resolves.toMatchObject({ connected: false, code: "missing_app_secret" });
  });

  it("should verify using current frontend form values", async () => {
    const queue = new RecordingIncomingQueue();
    const stop = vi.fn();
    const start = vi.fn((_input: unknown) => {
      (clientConfig?.onReady as (() => void) | undefined)?.();
    });
    let clientConfig: Record<string, unknown> | undefined;
    const manager = new FeishuWsClientManager({
      db: createDb([]),
      queue,
      clientFactory: (config) => {
        clientConfig = config;
        return { start, stop, getConnectionStatus: () => ({ state: "connected", lastConnectTime: Date.now() }) };
      },
      eventDispatcherFactory: () => ({ dispatcher: true })
    });

    await expect(manager.verifyConnection({
      tenantId: "tenant-1",
      status: "active",
      mode: "websocket",
      appId: "cli_1234567890abcdef",
      appSecret: "secret",
      apiBaseUrl: "https://open.feishu.cn/open-apis"
    })).resolves.toMatchObject({ connected: true, code: "connected", domain: "https://open.feishu.cn" });
    expect(start).toHaveBeenCalledWith({ eventDispatcher: { dispatcher: true } });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("should connect and manually disconnect tenant client", async () => {
    const stop = vi.fn();
    const start = vi.fn();
    const manager = new FeishuWsClientManager({
      db: createDb([createChannelRow()]),
      queue: new RecordingIncomingQueue(),
      clientFactory: () => ({ start, stop, getConnectionStatus: () => ({ state: "connected", lastConnectTime: Date.now() }) }),
      eventDispatcherFactory: () => ({ dispatcher: true })
    });

    await expect(manager.connectConnection({
      tenantId: "tenant-1",
      status: "active",
      mode: "websocket",
      appId: "cli_1234567890abcdef",
      appSecret: "secret"
    })).resolves.toMatchObject({ connected: true });
    await expect(manager.disconnect("tenant-1")).resolves.toMatchObject({ connected: false, lastError: "manual_disconnect" });
    await manager.refresh();

    expect(stop).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(manager.status("tenant-1")).toMatchObject({ connected: false, lastError: "manual_disconnect" });
  });
});

function createDb(rows: unknown[]): AppDatabase {
  return {
    select: () => ({
      from: () => ({
        where: async () => rows
      })
    })
  } as unknown as AppDatabase;
}

function createChannelRow(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: "tenant-1",
    channel: ChannelType.Feishu,
    status: "active",
    config: { mode: "websocket", appId: "cli_test", appSecret: "secret" },
    ...overrides
  };
}

function createWsEvent() {
  return {
    event_id: "event-001",
    sender: {
      sender_id: { open_id: "ou_user_1" },
      sender_type: "user",
      tenant_key: "tenant-key-1"
    },
    message: {
      message_id: "om_msg_1",
      chat_id: "oc_chat_1",
      chat_type: "group",
      message_type: "text",
      content: JSON.stringify({ text: "你好" })
    }
  };
}
