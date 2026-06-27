import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibredeskAdapter } from "../src/channels/libredesk/libredesk.adapter.js";
import { createChannelRegistry } from "../src/channels/channel-container.js";
import { ChannelRegistry } from "../src/channels/registry.js";
import { loadEnv } from "../src/config/env.js";
import { ChannelType } from "../src/types/channel.js";
import { toIncomingMessage } from "../src/types/channel.js";
import { InMemoryTenantConfigStore } from "../src/tenant/tenant-config-store.js";

function createLibredeskWebhookPayload(overrides: Record<string, unknown> = {}) {
  return {
    event: "message.created",
    message: {
      uuid: "msg-001",
      text_content: "我要退货请帮忙处理",
      sender_type: "contact",
      conversation: { uuid: "conv-001" },
      contact: { external_user_id: "ext-user-1", uuid: "contact-uuid-1" }
    },
    inbox: { id: "inbox-1" },
    ...overrides
  };
}

function createCurrentLibredeskPayload() {
  return {
    event: "message.created",
    payload: {
      id: 6,
      uuid: "4d70b515-c5df-4e87-9bdc-3d5729366498",
      conversation_uuid: "9c048ea2-45f5-480a-b49d-451da8d4f0db",
      content: "claudecode 有么？",
      text_content: "claudecode 有么？",
      sender_id: 6,
      sender_type: "contact",
      author: { id: 6, type: "visitor" }
    },
    timestamp: "2026-06-22T05:30:53Z"
  };
}

describe("LibredeskAdapter", () => {
  const adapter = new LibredeskAdapter();

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function signedRequest(tenantId: string, body: unknown, rawBody = JSON.stringify(body)) {
    const signature = "sha256=" + createHmac("sha256", "secret123").update(rawBody).digest("hex");

    return {
      headers: { "x-libredesk-tenant-id": tenantId, "x-libredesk-signature": signature },
      body,
      rawBody: Buffer.from(rawBody)
    };
  }

  it("normalize should filter agent and bot messages", async () => {
    const agentPayload = createLibredeskWebhookPayload();
    agentPayload.message.sender_type = "agent";
    const result = await adapter.normalize("t1", agentPayload);
    expect(result).toEqual([]);
  });

  it("normalize should produce NormalizedIncomingMessage for contact", async () => {
    const payload = createLibredeskWebhookPayload();
    const result = await adapter.normalize("t1", payload);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      tenantId: "t1",
      channel: "libredesk",
      userId: "ext-user-1",
      sessionId: "conv-001",
      messageId: "msg-001",
      text: "我要退货请帮忙处理"
    });
  });

  it("normalize should support current Libredesk payload shape", async () => {
    const result = await adapter.normalize("default", createCurrentLibredeskPayload());

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      tenantId: "default",
      channel: ChannelType.Libredesk,
      userId: "6",
      sessionId: "9c048ea2-45f5-480a-b49d-451da8d4f0db",
      messageId: "4d70b515-c5df-4e87-9bdc-3d5729366498",
      text: "claudecode 有么？",
      metadata: {
        externalConversationId: "9c048ea2-45f5-480a-b49d-451da8d4f0db",
        senderId: 6,
        authorId: 6,
        authorType: "visitor"
      }
    });
  });

  it("verify should use route tenant id", async () => {
    const signedAdapter = new LibredeskAdapter([{
      tenantId: "default",
      inboxId: undefined,
      webhookSecret: "secret123",
      apiBaseUrl: undefined,
      apiKey: undefined,
      apiSecret: undefined
    }]);
    const body = createCurrentLibredeskPayload();
    const rawBody = JSON.stringify(body);
    const signature = "sha256=" + createHmac("sha256", "secret123").update(rawBody).digest("hex");

    const result = await signedAdapter.verify({
      tenantId: "default",
      headers: { "x-libredesk-signature": signature },
      body,
      rawBody
    });

    expect(result).toEqual({ tenantId: "default" });
  });

  it("normalize should only accept message.created contact events", async () => {
    const result = await adapter.normalize("t1", createLibredeskWebhookPayload({ event: "conversation.updated" }));
    expect(result).toEqual([]);
  });

  it("verify should reject unknown tenant", async () => {
    const signedAdapter = new LibredeskAdapter([{
      tenantId: "known",
      inboxId: undefined,
      webhookSecret: "secret123",
      apiBaseUrl: undefined,
      apiKey: undefined,
      apiSecret: undefined
    }]);
    const result = await signedAdapter.verify(signedRequest("unknown", { foo: "bar" }));
    expect(result).toBeNull();
  });

  it("verify should reject configured tenant without secret", async () => {
    const unsignedAdapter = new LibredeskAdapter([{
      tenantId: "t1",
      inboxId: undefined,
      webhookSecret: undefined,
      apiBaseUrl: undefined,
      apiKey: undefined,
      apiSecret: undefined
    }]);
    const result = await unsignedAdapter.verify({ headers: { "x-libredesk-tenant-id": "t1" }, body: {}, rawBody: Buffer.from("{}") });
    expect(result).toBeNull();
  });

  it("verify should match tenant by inbox id and valid signature", async () => {
    const inboxAdapter = new LibredeskAdapter([{
      tenantId: "t-inbox",
      inboxId: "inbox-1",
      webhookSecret: "secret123",
      apiBaseUrl: undefined,
      apiKey: undefined,
      apiSecret: undefined
    }]);
    const payload = createLibredeskWebhookPayload();
    const rawBody = JSON.stringify(payload);
    const signature = "sha256=" + createHmac("sha256", "secret123").update(rawBody).digest("hex");
    const result = await inboxAdapter.verify({ headers: { "x-libredesk-signature": signature }, body: payload, rawBody });
    expect(result).toEqual({ tenantId: "t-inbox" });
  });

  it("verify should resolve tenant from inbox for non-message events", async () => {
    const inboxAdapter = new LibredeskAdapter([{
      tenantId: "t-inbox",
      inboxId: "inbox-1",
      webhookSecret: "secret123",
      apiBaseUrl: undefined,
      apiKey: undefined,
      apiSecret: undefined
    }]);
    const payload = { event: "conversation.updated", inbox: { id: "inbox-1" } };
    const rawBody = JSON.stringify(payload);
    const signature = "sha256=" + createHmac("sha256", "secret123").update(rawBody).digest("hex");

    const verification = await inboxAdapter.verify({ headers: { "x-libredesk-signature": signature }, body: payload, rawBody });
    const messages = await inboxAdapter.normalize("t-inbox", payload);

    expect(verification).toEqual({ tenantId: "t-inbox" });
    expect(messages).toEqual([]);
  });

  it("verify should reject invalid signature", async () => {
    const signedAdapter = new LibredeskAdapter([{
      tenantId: "t-signed",
      inboxId: undefined,
      webhookSecret: "secret123",
      apiBaseUrl: undefined,
      apiKey: undefined,
      apiSecret: undefined
    }]);
    const result = await signedAdapter.verify({
      headers: { "x-libredesk-tenant-id": "t-signed", "x-libredesk-signature": "sha256=bad" },
      body: { foo: "bar" },
      rawBody: Buffer.from('{ "foo" : "bar" }')
    });
    expect(result).toBeNull();
  });

  it("verify should accept valid raw body signature", async () => {
    const signedAdapter = new LibredeskAdapter([{
      tenantId: "t-signed",
      inboxId: undefined,
      webhookSecret: "secret123",
      apiBaseUrl: undefined,
      apiKey: undefined,
      apiSecret: undefined
    }]);
    const rawBody = '{ "foo" : "bar" }';
    const result = await signedAdapter.verify(signedRequest("t-signed", { foo: "bar" }, rawBody));
    expect(result).toEqual({ tenantId: "t-signed" });
  });

  it("send should throw when api is not configured", async () => {
    await expect(adapter.send({
      id: "out-1",
      tenantId: "unknown",
      channel: ChannelType.Libredesk,
      externalConversationId: "conv-1",
      content: "你好",
      createdAt: new Date().toISOString()
    })).rejects.toThrow(/not configured/);
  });

  it("send should abort when Libredesk API times out", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", (_url: string | URL | Request, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    });
    const timeoutAdapter = new LibredeskAdapter([{
      tenantId: "t1",
      inboxId: undefined,
      webhookSecret: "secret123",
      apiBaseUrl: "https://libredesk.example",
      apiKey: "key",
      apiSecret: "secret",
      sendTimeoutMs: 1
    }]);

    const sendPromise = timeoutAdapter.send({
      id: "out-1",
      tenantId: "t1",
      channel: ChannelType.Libredesk,
      externalConversationId: "conv-1",
      content: "你好",
      createdAt: new Date().toISOString()
    });
    const assertion = expect(sendPromise).rejects.toThrow(/aborted/i);
    await vi.advanceTimersByTimeAsync(2);

    await assertion;
  });

  it("send should use Libredesk message payload and basic auth", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const sendAdapter = new LibredeskAdapter([{
      tenantId: "t1",
      inboxId: undefined,
      webhookSecret: "secret123",
      apiBaseUrl: "https://libredesk.example",
      apiKey: "key",
      apiSecret: "secret"
    }]);

    await sendAdapter.send({
      id: "out-1",
      tenantId: "t1",
      channel: ChannelType.Libredesk,
      externalConversationId: "conv-1",
      content: "你好",
      createdAt: new Date().toISOString()
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://libredesk.example/api/v1/conversations/conv-1/messages");
    expect(calls[0]?.init?.headers).toMatchObject({
      "content-type": "application/json",
      authorization: `Basic ${Buffer.from("key:secret").toString("base64")}`
    });
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      attachments: [],
      message: "你好",
      private: false,
      sender_type: "agent"
    });
  });

  it("verify and send should use active DB channel config", async () => {
    const store = new InMemoryTenantConfigStore();
    store.channels.push({
      tenantId: "tenant-db",
      channel: ChannelType.Libredesk,
      externalTenantId: null,
      inboxId: "inbox-1",
      status: "active",
      config: {
        webhookSecret: "db-secret",
        apiBaseUrl: "https://libredesk.example",
        apiKey: "db-key",
        apiSecret: "db-api-secret"
      }
    });
    const dbAdapter = new LibredeskAdapter([], store);
    const payload = createLibredeskWebhookPayload();
    const rawBody = JSON.stringify(payload);
    const signature = "sha256=" + createHmac("sha256", "db-secret").update(rawBody).digest("hex");
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    await expect(dbAdapter.verify({ headers: { "x-libredesk-signature": signature }, body: payload, rawBody }))
      .resolves.toEqual({ tenantId: "tenant-db" });
    await dbAdapter.send({
      id: "out-db",
      tenantId: "tenant-db",
      channel: ChannelType.Libredesk,
      externalConversationId: "conv-db",
      content: "你好",
      createdAt: new Date().toISOString()
    });

    expect(calls[0]?.init?.headers).toMatchObject({
      authorization: `Basic ${Buffer.from("db-key:db-api-secret").toString("base64")}`
    });
  });

  it("verify should resolve DB channel config by external tenant id", async () => {
    const store = new InMemoryTenantConfigStore();
    store.channels.push({
      tenantId: "tenant-internal",
      channel: ChannelType.Libredesk,
      externalTenantId: "libredesk-external",
      inboxId: null,
      status: "active",
      config: { webhookSecret: "external-secret" }
    });
    const dbAdapter = new LibredeskAdapter([], store);
    const payload = createCurrentLibredeskPayload();
    const rawBody = JSON.stringify(payload);
    const signature = "sha256=" + createHmac("sha256", "external-secret").update(rawBody).digest("hex");

    await expect(dbAdapter.verify({
      headers: {
        "x-libredesk-tenant-id": "libredesk-external",
        "x-libredesk-signature": signature
      },
      body: payload,
      rawBody
    })).resolves.toEqual({ tenantId: "tenant-internal" });
  });

  it("verify should not fall back to inbox when explicit external tenant mismatches", async () => {
    const store = new InMemoryTenantConfigStore();
    store.channels.push({
      tenantId: "tenant-internal",
      channel: ChannelType.Libredesk,
      externalTenantId: "libredesk-external",
      inboxId: "inbox-1",
      status: "active",
      config: { webhookSecret: "external-secret" }
    });
    const dbAdapter = new LibredeskAdapter([], store);
    const payload = createLibredeskWebhookPayload();
    const rawBody = JSON.stringify(payload);
    const signature = "sha256=" + createHmac("sha256", "external-secret").update(rawBody).digest("hex");

    await expect(dbAdapter.verify({
      headers: {
        "x-libredesk-tenant-id": "wrong-external",
        "x-libredesk-signature": signature
      },
      body: payload,
      rawBody
    })).resolves.toBeNull();
  });

  it("logs should not include Libredesk channel credentials", async () => {
    const logPayloads: unknown[] = [];
    const safeLogAdapter = new LibredeskAdapter([{
      tenantId: "safe-log",
      inboxId: undefined,
      webhookSecret: "super-secret",
      apiBaseUrl: "https://libredesk.example",
      apiKey: "api-key-secret",
      apiSecret: "api-secret-value"
    }]);
    const rawBody = JSON.stringify({ ok: true });
    const expectedSignature = createHmac("sha256", "super-secret").update(rawBody).digest("hex");

    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await safeLogAdapter.verify({
      tenantId: "safe-log",
      headers: {
        "x-libredesk-signature": "sha256=bad",
        authorization: "Bearer should-not-log",
        cookie: "session=should-not-log"
      },
      body: { ok: true },
      rawBody,
      log: {
        info: (payload: Record<string, unknown>) => logPayloads.push(payload),
        warn: (payload: Record<string, unknown>) => logPayloads.push(payload)
      }
    });
    await safeLogAdapter.send({
      id: "out-log",
      tenantId: "safe-log",
      channel: ChannelType.Libredesk,
      externalConversationId: "conv-log",
      content: "你好",
      createdAt: new Date().toISOString()
    });

    const serialized = JSON.stringify(logPayloads);
    expect(serialized).not.toContain("super-secret");
    expect(serialized).not.toContain("api-key-secret");
    expect(serialized).not.toContain("api-secret-value");
    expect(serialized).not.toContain("x-libredesk-signature");
    expect(serialized).not.toContain("should-not-log");
    expect(serialized).not.toContain(expectedSignature);
    expect(serialized).not.toContain(rawBody);
  });

  it("channel registry should not register Libredesk without tenant config", () => {
    const registry = createChannelRegistry({
      PORT: 3000,
      DATABASE_URL: "postgres://postgres:postgres@localhost:5432/convo",
      REDIS_URL: "redis://localhost:6379",
      FLOW_DIRECTORY: "flows",
      PRODUCT_CATALOG_DRIVER: "memory",
      LIBREDESK_SEND_TIMEOUT_MS: 10_000,
      CUSTOMER_CHAT_AGENT_NAME: "客服 010",
      CUSTOMER_CHAT_TIMEOUT_MS: 10_000
    });
    expect(registry.get(ChannelType.Libredesk)).toBeUndefined();
  });

  it("empty optional env strings should not enable Libredesk", () => {
    const env = loadEnv({ LIBREDESK_TENANT_ID: "", LIBREDESK_WEBHOOK_SECRET: "" });
    const registry = createChannelRegistry(env);

    expect(env.LIBREDESK_TENANT_ID).toBeUndefined();
    expect(env.LIBREDESK_WEBHOOK_SECRET).toBeUndefined();
    expect(registry.get(ChannelType.Libredesk)).toBeUndefined();
  });

  it("channel registry should require Libredesk webhook secret", () => {
    expect(() => createChannelRegistry({
      PORT: 3000,
      DATABASE_URL: "postgres://postgres:postgres@localhost:5432/convo",
      REDIS_URL: "redis://localhost:6379",
      FLOW_DIRECTORY: "flows",
      PRODUCT_CATALOG_DRIVER: "memory",
      LIBREDESK_TENANT_ID: "t1",
      LIBREDESK_SEND_TIMEOUT_MS: 10_000,
      CUSTOMER_CHAT_AGENT_NAME: "客服 010",
      CUSTOMER_CHAT_TIMEOUT_MS: 10_000
    })).toThrow(/LIBREDESK_WEBHOOK_SECRET/);
  });

  it("channel registry should require complete Libredesk send config", () => {
    expect(() => createChannelRegistry({
      PORT: 3000,
      DATABASE_URL: "postgres://postgres:postgres@localhost:5432/convo",
      REDIS_URL: "redis://localhost:6379",
      FLOW_DIRECTORY: "flows",
      PRODUCT_CATALOG_DRIVER: "memory",
      LIBREDESK_TENANT_ID: "t1",
      LIBREDESK_WEBHOOK_SECRET: "secret123",
      LIBREDESK_API_BASE_URL: "https://libredesk.example",
      LIBREDESK_API_KEY: "key",
      LIBREDESK_SEND_TIMEOUT_MS: 10_000,
      CUSTOMER_CHAT_AGENT_NAME: "客服 010",
      CUSTOMER_CHAT_TIMEOUT_MS: 10_000
    })).toThrow(/LIBREDESK_API_BASE_URL, LIBREDESK_API_KEY and LIBREDESK_API_SECRET/);
  });
});

describe("ChannelRegistry", () => {
  it("should register and retrieve adapters", () => {
    const registry = new ChannelRegistry();
    const adapter = new LibredeskAdapter();

    registry.register(adapter);
    expect(registry.get(ChannelType.Libredesk)).toBe(adapter);
    expect(registry.get("nonexistent")).toBeUndefined();
  });

  it("should throw on duplicate registration", () => {
    const registry = new ChannelRegistry();
    registry.register(new LibredeskAdapter());
    expect(() => registry.register(new LibredeskAdapter())).toThrow(/already registered/);
  });
});

describe("toIncomingMessage", () => {
  it("should map normalized fields to existing IncomingMessage", () => {
    const result = toIncomingMessage({
      tenantId: "t1",
      channel: "libredesk",
      userId: "u1",
      sessionId: "s1",
      messageId: "m1",
      text: "你好",
      raw: { original: true },
      metadata: { key: "value" }
    });

    expect(result).toEqual({
      userId: "u1",
      sessionId: "s1",
      tenantId: "t1",
      channel: "libredesk",
      message: "你好",
      metadata: {
        key: "value",
        messageId: "m1",
        raw: { original: true }
      }
    });
  });
});
