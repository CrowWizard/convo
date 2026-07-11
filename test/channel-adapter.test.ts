import { createCipheriv, createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeishuAdapter } from "../src/channels/feishu/feishu.adapter.js";
import { LibredeskAdapter } from "../src/channels/libredesk/libredesk.adapter.js";
import { OmnipulseAdapter } from "../src/channels/omnipulse/omnipulse.adapter.js";
import { WecomKfAdapter } from "../src/channels/wecom-kf/wecom-kf.adapter.js";
import { createChannelRegistry } from "../src/channels/channel-container.js";
import { ChannelRegistry } from "../src/channels/registry.js";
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

function createOmnipulsePayload(overrides: Record<string, unknown> = {}) {
  return {
    event: "message.incoming",
    timestamp: "2026-07-07T10:00:00Z",
    payload: {
      message_id: "wamid.xxx",
      session_id: "sess_xxx",
      chat_id: "85212345678@s.whatsapp.net",
      direction: "incoming",
      type: "text",
      subtype: "",
      text: "你好，我想咨询订单",
      sender_id: "85212345678@s.whatsapp.net",
      sent_at: "2026-07-07T10:00:00Z"
    },
    ...overrides
  };
}

function createFeishuMessagePayload(overrides: Record<string, unknown> = {}) {
  return {
    schema: "2.0",
    header: {
      event_id: "event-001",
      event_type: "im.message.receive_v1",
      create_time: "1608725989000",
      token: "verify-token",
      app_id: "cli_test",
      tenant_key: "tenant-key-1"
    },
    event: {
      sender: {
        sender_id: { open_id: "ou_user_1", user_id: "user_1", union_id: "on_user_1" },
        sender_type: "user",
        tenant_key: "tenant-key-1"
      },
      message: {
        message_id: "om_msg_1",
        chat_id: "oc_chat_1",
        chat_type: "group",
        message_type: "text",
        content: JSON.stringify({ text: "@_user_1 你好" }),
        mentions: [{ key: "@_user_1" }]
      }
    },
    ...overrides
  };
}

const wecomEncodingAesKey = Buffer.from("12345678901234567890123456789012").toString("base64").replace(/=$/, "");

function encryptWecomMessage(message: string, corpId = "ww-test") {
  const key = Buffer.from(`${wecomEncodingAesKey}=`, "base64");
  const messageBuffer = Buffer.from(message);
  const lengthBuffer = Buffer.alloc(4);
  lengthBuffer.writeUInt32BE(messageBuffer.length, 0);
  const plain = Buffer.concat([Buffer.alloc(16, 1), lengthBuffer, messageBuffer, Buffer.from(corpId)]);
  const cipher = createCipheriv("aes-256-cbc", key, key.subarray(0, 16));
  return Buffer.concat([cipher.update(plain), cipher.final()]).toString("base64");
}

function signWecomMessage(token: string, timestamp: string, nonce: string, encrypted: string) {
  return createHash("sha1").update([token, timestamp, nonce, encrypted].sort().join("")).digest("hex");
}

function createWecomEncryptedRequest(message: string) {
  const encrypted = encryptWecomMessage(message);
  const timestamp = "1700000000";
  const nonce = "nonce-1";
  const signature = signWecomMessage("callback-token", timestamp, nonce, encrypted);
  const body = `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`;

  return { encrypted, timestamp, nonce, signature, body };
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
      CONVERSATION_SKILL_DIRECTORY: "conversation-skills",
      PRODUCT_CATALOG_DRIVER: "memory",
      CUSTOMER_CHAT_AGENT_NAME: "客服 010",
      CUSTOMER_CHAT_TIMEOUT_MS: 10_000
    });
    expect(registry.get(ChannelType.Libredesk)).toBeUndefined();
  });
});

describe("OmnipulseAdapter", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function signedOmnipulseRequest(tenantId: string, body: unknown, rawBody = JSON.stringify(body)) {
    const signature = "sha256=" + createHmac("sha256", "secret123").update(rawBody).digest("hex");

    return {
      tenantId,
      headers: { "x-omnipulse-signature": signature },
      body,
      rawBody: Buffer.from(rawBody)
    };
  }

  it("normalize should produce NormalizedIncomingMessage for incoming text", async () => {
    const adapter = new OmnipulseAdapter();
    const result = await adapter.normalize("t1", createOmnipulsePayload());

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      tenantId: "t1",
      channel: ChannelType.Omnipulse,
      userId: "85212345678@s.whatsapp.net",
      sessionId: "sess_xxx:85212345678@s.whatsapp.net",
      messageId: "wamid.xxx",
      text: "你好，我想咨询订单",
      metadata: {
        externalConversationId: "sess_xxx:85212345678@s.whatsapp.net",
        omnipulseSessionId: "sess_xxx",
        chatId: "85212345678@s.whatsapp.net"
      }
    });
  });

  it("normalize should filter unsupported events", async () => {
    const adapter = new OmnipulseAdapter();
    const result = await adapter.normalize("t1", createOmnipulsePayload({ event: "message.updated" }));
    expect(result).toEqual([]);
  });

  it("verify should accept route tenant with valid signature", async () => {
    const adapter = new OmnipulseAdapter([{
      tenantId: "t1",
      webhookSecret: "secret123",
      apiBaseUrl: undefined,
      apiSecret: undefined
    }]);
    const body = createOmnipulsePayload();

    await expect(adapter.verify(signedOmnipulseRequest("t1", body))).resolves.toEqual({ tenantId: "t1" });
  });

  it("verify should reject invalid signature", async () => {
    const adapter = new OmnipulseAdapter([{
      tenantId: "t1",
      webhookSecret: "secret123",
      apiBaseUrl: undefined,
      apiSecret: undefined
    }]);

    await expect(adapter.verify({
      tenantId: "t1",
      headers: { "x-omnipulse-signature": "sha256=bad" },
      body: createOmnipulsePayload(),
      rawBody: Buffer.from("{}")
    })).resolves.toBeNull();
  });

  it("send should call OmniPulse text message endpoint with bearer secret", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ message_id: "msg_xxx", status: "queued" }), { status: 202 });
    });
    const adapter = new OmnipulseAdapter([{
      tenantId: "t1",
      webhookSecret: "secret123",
      apiBaseUrl: "https://omnipulse.example",
      apiSecret: "account-secret"
    }]);

    await adapter.send({
      id: "out-1",
      tenantId: "t1",
      channel: ChannelType.Omnipulse,
      externalConversationId: "sess_xxx:85212345678@s.whatsapp.net",
      content: "您好，订单问题我来帮您确认。",
      createdAt: new Date().toISOString()
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://omnipulse.example/v1/sessions/sess_xxx/messages/text");
    expect(calls[0]?.init?.headers).toMatchObject({
      "content-type": "application/json",
      authorization: "Bearer account-secret"
    });
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      chat_id: "85212345678@s.whatsapp.net",
      text: "您好，订单问题我来帮您确认。"
    });
  });

  it("verify and send should use active DB channel config", async () => {
    const store = new InMemoryTenantConfigStore();
    store.channels.push({
      tenantId: "tenant-db",
      channel: ChannelType.Omnipulse,
      externalTenantId: null,
      inboxId: null,
      status: "active",
      config: {
        webhookSecret: "db-secret",
        apiBaseUrl: "https://omnipulse.example",
        apiSecret: "db-api-secret"
      }
    });
    const adapter = new OmnipulseAdapter([], store);
    const payload = createOmnipulsePayload();
    const rawBody = JSON.stringify(payload);
    const signature = "sha256=" + createHmac("sha256", "db-secret").update(rawBody).digest("hex");
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ message_id: "msg_xxx", status: "queued" }), { status: 202 });
    });

    await expect(adapter.verify({ tenantId: "tenant-db", headers: { "x-omnipulse-signature": signature }, body: payload, rawBody }))
      .resolves.toEqual({ tenantId: "tenant-db" });
    await adapter.send({
      id: "out-db",
      tenantId: "tenant-db",
      channel: ChannelType.Omnipulse,
      externalConversationId: "sess_db:chat_db",
      content: "你好",
      createdAt: new Date().toISOString()
    });

    expect(calls[0]?.init?.headers).toMatchObject({ authorization: "Bearer db-api-secret" });
  });

  it("channel registry should register OmniPulse with tenant config", () => {
    const registry = createChannelRegistry({
      PORT: 3000,
      DATABASE_URL: "postgres://postgres:postgres@localhost:5432/convo",
      REDIS_URL: "redis://localhost:6379",
      FLOW_DIRECTORY: "flows",
      CONVERSATION_SKILL_DIRECTORY: "conversation-skills",
      PRODUCT_CATALOG_DRIVER: "memory",
      CUSTOMER_CHAT_AGENT_NAME: "客服 010",
      CUSTOMER_CHAT_TIMEOUT_MS: 10_000
    }, new InMemoryTenantConfigStore());
    expect(registry.get(ChannelType.Omnipulse)).toBeInstanceOf(OmnipulseAdapter);
  });
});

describe("FeishuAdapter", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("normalize should produce NormalizedIncomingMessage for text user messages", async () => {
    const adapter = new FeishuAdapter();
    const result = await adapter.normalize("t1", createFeishuMessagePayload());

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      tenantId: "t1",
      channel: ChannelType.Feishu,
      userId: "ou_user_1",
      sessionId: "oc_chat_1",
      messageId: "om_msg_1",
      text: "你好",
      metadata: {
        externalConversationId: "oc_chat_1",
        feishuTenantKey: "tenant-key-1",
        chatType: "group",
        eventId: "event-001"
      }
    });
  });

  it("normalize should filter bot and non-text messages", async () => {
    const adapter = new FeishuAdapter();
    const botPayload = createFeishuMessagePayload({
      event: {
        ...createFeishuMessagePayload().event,
        sender: { sender_id: { open_id: "ou_bot" }, sender_type: "bot", tenant_key: "tenant-key-1" }
      }
    });
    const imagePayload = createFeishuMessagePayload({
      event: {
        ...createFeishuMessagePayload().event,
        message: { ...createFeishuMessagePayload().event.message, message_type: "image" }
      }
    });

    await expect(adapter.normalize("t1", botPayload)).resolves.toEqual([]);
    await expect(adapter.normalize("t1", imagePayload)).resolves.toEqual([]);
  });

  it("verify should accept Feishu event by route tenant config", async () => {
    const adapter = new FeishuAdapter([{
      tenantId: "t1",
      externalTenantId: undefined,
      verificationToken: "verify-token",
      appId: "cli_test",
      appSecret: undefined,
      apiBaseUrl: undefined,
      receiveIdType: undefined
    }]);

    await expect(adapter.verify({ tenantId: "t1", body: createFeishuMessagePayload() })).resolves.toEqual({ tenantId: "t1" });
  });

  it("verify should reject invalid Feishu token", async () => {
    const adapter = new FeishuAdapter([{
      tenantId: "t1",
      externalTenantId: undefined,
      verificationToken: "verify-token",
      appId: "cli_test",
      appSecret: undefined,
      apiBaseUrl: undefined,
      receiveIdType: undefined
    }]);
    const payload = createFeishuMessagePayload({ header: { ...createFeishuMessagePayload().header, token: "wrong" } });

    await expect(adapter.verify({ tenantId: "t1", body: payload })).resolves.toBeNull();
  });

  it("verify should support Feishu URL challenge", async () => {
    const adapter = new FeishuAdapter([{
      tenantId: "t1",
      externalTenantId: undefined,
      verificationToken: "verify-token",
      appId: undefined,
      appSecret: undefined,
      apiBaseUrl: undefined,
      receiveIdType: undefined
    }]);

    await expect(adapter.verify({
      tenantId: "t1",
      body: { type: "url_verification", token: "verify-token", challenge: "challenge-value" }
    })).resolves.toEqual({ tenantId: "t1" });
  });

  it("verify should resolve DB channel config by Feishu tenant key", async () => {
    const store = new InMemoryTenantConfigStore();
    store.channels.push({
      tenantId: "tenant-internal",
      channel: ChannelType.Feishu,
      externalTenantId: "tenant-key-1",
      inboxId: null,
      status: "active",
      config: { verificationToken: "verify-token", appId: "cli_test" }
    });
    const adapter = new FeishuAdapter([], store);

    await expect(adapter.verify({ body: createFeishuMessagePayload() })).resolves.toEqual({ tenantId: "tenant-internal" });
  });

  it("send should fetch token once and use Feishu text payload", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });

      if (String(url).includes("tenant_access_token")) {
        return new Response(JSON.stringify({ code: 0, msg: "ok", tenant_access_token: "token-1", expire: 7200 }), { status: 200 });
      }

      return new Response(JSON.stringify({ code: 0, msg: "success", data: { message_id: "om_out" } }), { status: 200 });
    });
    const adapter = new FeishuAdapter([{
      tenantId: "t1",
      externalTenantId: undefined,
      verificationToken: "verify-token",
      appId: "cli_test",
      appSecret: "app-secret",
      apiBaseUrl: "https://open.feishu.cn",
      receiveIdType: "chat_id"
    }]);
    const outbound = {
      id: "out-1",
      tenantId: "t1",
      channel: ChannelType.Feishu,
      externalConversationId: "oc_chat_1",
      content: "你好",
      createdAt: new Date().toISOString()
    };

    await adapter.send(outbound);
    await adapter.send({ ...outbound, id: "out-2", content: "第二条" });

    expect(calls).toHaveLength(3);
    expect(calls[0]?.url).toBe("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ app_id: "cli_test", app_secret: "app-secret" });
    expect(calls[1]?.url).toBe("https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id");
    expect(calls[1]?.init?.headers).toMatchObject({ authorization: "Bearer token-1" });
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({
      receive_id: "oc_chat_1",
      msg_type: "text",
      content: JSON.stringify({ text: "你好" }),
      uuid: "out-1"
    });
  });
});

describe("WecomKfAdapter", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function createAdapter() {
    return new WecomKfAdapter([{
      tenantId: "t1",
      externalTenantId: undefined,
      corpId: "ww-test",
      corpSecret: "corp-secret",
      callbackToken: "callback-token",
      encodingAesKey: wecomEncodingAesKey,
      openKfId: "wk-test",
      apiBaseUrl: "https://qyapi.weixin.qq.com"
    }]);
  }

  it("verify should accept WeCom KF URL challenge", async () => {
    const adapter = createAdapter();
    const encrypted = encryptWecomMessage("challenge-ok");
    const signature = signWecomMessage("callback-token", "1700000000", "nonce-1", encrypted);

    await expect(adapter.verify({
      tenantId: "t1",
      query: {
        msg_signature: signature,
        timestamp: "1700000000",
        nonce: "nonce-1",
        echostr: encrypted
      }
    })).resolves.toEqual({ tenantId: "t1", challenge: "challenge-ok" });
  });

  it("verify should reject invalid WeCom KF signature", async () => {
    const adapter = createAdapter();
    const encrypted = encryptWecomMessage("challenge-ok");

    await expect(adapter.verify({
      tenantId: "t1",
      query: {
        msg_signature: "bad-signature",
        timestamp: "1700000000",
        nonce: "nonce-1",
        echostr: encrypted
      }
    })).resolves.toBeNull();
  });

  it("normalize should sync WeCom KF text messages", async () => {
    const adapter = createAdapter();
    const eventXml = [
      "<xml>",
      "<ToUserName><![CDATA[ww-test]]></ToUserName>",
      "<MsgType><![CDATA[event]]></MsgType>",
      "<Event><![CDATA[kf_msg_or_event]]></Event>",
      "<Token><![CDATA[event-token]]></Token>",
      "<OpenKfId><![CDATA[wk-test]]></OpenKfId>",
      "</xml>"
    ].join("");
    const request = createWecomEncryptedRequest(eventXml);
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });

      if (String(url).includes("gettoken")) {
        return new Response(JSON.stringify({ errcode: 0, errmsg: "ok", access_token: "access-token", expires_in: 7200 }), { status: 200 });
      }

      return new Response(JSON.stringify({
        errcode: 0,
        errmsg: "ok",
        next_cursor: "cursor-1",
        msg_list: [{
          msgid: "msg-1",
          open_kfid: "wk-test",
          external_userid: "external-user-1",
          origin: 3,
          msgtype: "text",
          text: { content: "你好" }
        }]
      }), { status: 200 });
    });

    await expect(adapter.verify({
      tenantId: "t1",
      query: { msg_signature: request.signature, timestamp: request.timestamp, nonce: request.nonce },
      body: request.body
    })).resolves.toEqual({ tenantId: "t1" });
    const result = await adapter.normalize("t1", request.body);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      tenantId: "t1",
      channel: ChannelType.WecomKf,
      userId: "external-user-1",
      sessionId: "wk-test:external-user-1",
      messageId: "msg-1",
      text: "你好",
      metadata: {
        externalConversationId: "wk-test:external-user-1",
        openKfId: "wk-test",
        externalUserId: "external-user-1"
      }
    });
    expect(calls[1]?.url).toBe("https://qyapi.weixin.qq.com/cgi-bin/kf/sync_msg?access_token=access-token");
    expect(JSON.parse(String(calls[1]?.init?.body))).toMatchObject({ token: "event-token", open_kfid: "wk-test" });
  });

  it("send should use WeCom KF send_msg text payload", async () => {
    const adapter = createAdapter();
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });

      if (String(url).includes("gettoken")) {
        return new Response(JSON.stringify({ errcode: 0, errmsg: "ok", access_token: "access-token", expires_in: 7200 }), { status: 200 });
      }

      return new Response(JSON.stringify({ errcode: 0, errmsg: "ok", msgid: "out-1" }), { status: 200 });
    });

    await adapter.send({
      id: "out-1",
      tenantId: "t1",
      channel: ChannelType.WecomKf,
      externalConversationId: "wk-test:external-user-1",
      content: "回复内容",
      createdAt: new Date().toISOString()
    });

    expect(calls[1]?.url).toBe("https://qyapi.weixin.qq.com/cgi-bin/kf/send_msg?access_token=access-token");
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({
      touser: "external-user-1",
      open_kfid: "wk-test",
      msgid: "out-1",
      msgtype: "text",
      text: { content: "回复内容" }
    });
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
