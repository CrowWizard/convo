import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { registerChannelWebhookController } from "../src/api/channel-webhook.controller.js";
import type { ChannelAdapter } from "../src/channels/adapter.js";
import { ChannelRegistry } from "../src/channels/registry.js";
import { ChannelType } from "../src/types/channel.js";
import type { NormalizedIncomingMessage } from "../src/types/channel.js";

class InMemoryQueue {
  public messages: NormalizedIncomingMessage[] = [];

  public async enqueue(message: NormalizedIncomingMessage): Promise<void> {
    this.messages.push(message);
  }
}

function createRecordingAdapter(channel: ChannelType): { adapter: ChannelAdapter; calls: NormalizedIncomingMessage[] } {
  const calls: NormalizedIncomingMessage[] = [];

  return {
    calls,
    adapter: {
      channel,
      verify: async () => ({ tenantId: "t1" }),
      normalize: async (tenantId, _payload) => {
        return [{
          tenantId,
          channel,
          userId: "u1",
          sessionId: "s1",
          messageId: `msg-${calls.length + 1}`,
          text: "测试消息",
          raw: {},
          metadata: {}
        }];
      },
      send: async () => {}
    }
  };
}

describe("ChannelWebhookController", () => {
  it("should return 404 for unknown channel", async () => {
    const app = Fastify({ logger: false });
    await registerChannelWebhookController(app, new ChannelRegistry(), new InMemoryQueue());
    await app.ready();

    const response = await app.inject({ method: "POST", url: "/api/channels/unknown/t1/webhook", payload: {} });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "channel_not_found" });
    await app.close();
  });

  it("should return 401 when verification fails", async () => {
    const registry = new ChannelRegistry();
    registry.register({
      channel: ChannelType.Api,
      verify: async () => null,
      normalize: async () => [],
      send: async () => {}
    });

    const app = Fastify({ logger: false });
    await registerChannelWebhookController(app, registry, new InMemoryQueue());
    await app.ready();

    const response = await app.inject({ method: "POST", url: "/api/channels/api/t1/webhook", payload: {} });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "invalid_signature" });
    await app.close();
  });

  it("should not keep old channel webhook URL", async () => {
    const registry = new ChannelRegistry();
    const { adapter } = createRecordingAdapter(ChannelType.Libredesk);
    registry.register(adapter);

    const app = Fastify({ logger: false });
    await registerChannelWebhookController(app, registry, new InMemoryQueue());
    await app.ready();

    const response = await app.inject({ method: "POST", url: "/api/channels/libredesk/webhook", payload: { event: "test" } });
    expect(response.statusCode).toBe(404);
    await app.close();
  });

  it("should enqueue message from tenant webhook URL", async () => {
    const registry = new ChannelRegistry();
    const { adapter, calls } = createRecordingAdapter(ChannelType.Libredesk);
    registry.register(adapter);

    const queue = new InMemoryQueue();
    const app = Fastify({ logger: false });
    await registerChannelWebhookController(app, registry, queue);
    await app.ready();

    const response = await app.inject({ method: "POST", url: "/api/channels/libredesk/t1/webhook", payload: { event: "test" } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ accepted: 1 });
    expect(queue.messages).toHaveLength(1);
    expect(queue.messages[0]).toMatchObject({ tenantId: "t1", channel: "libredesk" });
    await app.close();
  });

  it("should return Feishu challenge without enqueueing message", async () => {
    const registry = new ChannelRegistry();
    registry.register({
      channel: ChannelType.Feishu,
      verify: async () => ({ tenantId: "t1" }),
      normalize: async () => {
        throw new Error("challenge should not normalize");
      },
      send: async () => {}
    });

    const queue = new InMemoryQueue();
    const app = Fastify({ logger: false });
    await registerChannelWebhookController(app, registry, queue);
    await app.ready();

    const response = await app.inject({
      method: "POST",
      url: "/api/channels/feishu/t1/webhook",
      payload: { type: "url_verification", token: "token", challenge: "challenge-value" }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ challenge: "challenge-value" });
    expect(queue.messages).toEqual([]);
    await app.close();
  });

  it("should return adapter challenge for GET webhook verification", async () => {
    const registry = new ChannelRegistry();
    registry.register({
      channel: ChannelType.WecomKf,
      verify: async () => ({ tenantId: "t1", challenge: "plain-challenge" }),
      normalize: async () => {
        throw new Error("challenge should not normalize");
      },
      send: async () => {}
    });

    const queue = new InMemoryQueue();
    const app = Fastify({ logger: false });
    await registerChannelWebhookController(app, registry, queue);
    await app.ready();

    const response = await app.inject({ method: "GET", url: "/api/channels/wecom_kf/t1/webhook" });

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("plain-challenge");
    expect(queue.messages).toEqual([]);
    await app.close();
  });

  it("should return 503 when enqueue fails", async () => {
    const registry = new ChannelRegistry();
    const { adapter } = createRecordingAdapter(ChannelType.Libredesk);
    registry.register(adapter);

    const app = Fastify({ logger: false });
    await registerChannelWebhookController(app, registry, {
      enqueue: async () => {
        throw new Error("queue down");
      }
    });
    await app.ready();

    const response = await app.inject({ method: "POST", url: "/api/channels/libredesk/t1/webhook", payload: { event: "test" } });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: "channel_webhook_unavailable" });
    await app.close();
  });
});
