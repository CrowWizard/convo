import { describe, expect, it } from "vitest";
import type { ChannelAdapter } from "../src/channels/adapter.js";
import { ChannelRegistry } from "../src/channels/registry.js";
import { ChannelMessageProcessor } from "../src/queue/message-processor.js";
import { InMemoryMessageDeduplicator } from "../src/queue/message-deduplicator.js";
import type { OutboundMessageQueue } from "../src/queue/message-queue.js";
import { OutboundMessageProcessor } from "../src/queue/outbound-message-processor.js";
import type { RuntimeService } from "../src/runtime/runtime.service.js";
import { ChannelType } from "../src/types/channel.js";
import type { NormalizedIncomingMessage, OutboundMessage } from "../src/types/channel.js";

function createMockRuntime(reply: string): RuntimeService {
  return {
    handleMessage: async () => ({ reply, state: {} })
  } as unknown as RuntimeService;
}

function createMockAdapter(channel: ChannelType, send: (msg: OutboundMessage) => Promise<void> = async () => {}): ChannelAdapter {
  return {
    channel,
    verify: async () => ({ tenantId: "t1" }),
    normalize: async () => [],
    send
  };
}

function normalizedMessage(overrides: Partial<NormalizedIncomingMessage> = {}): NormalizedIncomingMessage {
  return {
    tenantId: "t1",
    channel: ChannelType.Api,
    userId: "u1",
    sessionId: "s1",
    messageId: "m1",
    text: "你好",
    raw: {},
    metadata: {},
    ...overrides
  };
}

class InMemoryOutboundQueue implements OutboundMessageQueue {
  public messages: OutboundMessage[] = [];

  public async enqueue(message: OutboundMessage): Promise<void> {
    this.messages.push(message);
  }
}

describe("InMemoryMessageDeduplicator", () => {
  it("should return false on first occurrence and true on duplicate", async () => {
    const dedup = new InMemoryMessageDeduplicator();
    const msg = normalizedMessage();

    expect(await dedup.isCompleted(msg)).toBe(false);
    await dedup.markCompleted(msg);
    expect(await dedup.isCompleted(msg)).toBe(true);
  });

  it("should distinguish messages by tenant/channel/messageId", async () => {
    const dedup = new InMemoryMessageDeduplicator();

    await dedup.markCompleted(normalizedMessage({ tenantId: "t1", channel: ChannelType.Api, messageId: "m1" }));
    expect(await dedup.isCompleted(normalizedMessage({ tenantId: "t1", channel: ChannelType.Api, messageId: "m1" }))).toBe(true);
    expect(await dedup.isCompleted(normalizedMessage({ tenantId: "t2", channel: ChannelType.Api, messageId: "m1" }))).toBe(false);
    expect(await dedup.isCompleted(normalizedMessage({ tenantId: "t1", channel: ChannelType.Libredesk, messageId: "m1" }))).toBe(false);
    expect(await dedup.isCompleted(normalizedMessage({ tenantId: "t1", channel: ChannelType.Api, messageId: "m2" }))).toBe(false);
  });
});

describe("ChannelMessageProcessor", () => {
  it("should skip duplicate messages", async () => {
    const registry = new ChannelRegistry();
    registry.register(createMockAdapter(ChannelType.Api));
    const outboundQueue = new InMemoryOutboundQueue();
    const dedup = new InMemoryMessageDeduplicator();
    const processor = new ChannelMessageProcessor(createMockRuntime("回复1"), registry, dedup, outboundQueue);

    let result = await processor.process(normalizedMessage());
    expect(result.skipped).toBe(false);
    expect(outboundQueue.messages).toHaveLength(1);

    result = await processor.process(normalizedMessage());
    expect(result.skipped).toBe(true);
    expect(outboundQueue.messages).toHaveLength(1);
  });

  it("should call RuntimeService then enqueue outbound message", async () => {
    const registry = new ChannelRegistry();
    registry.register(createMockAdapter(ChannelType.Api));
    const outboundQueue = new InMemoryOutboundQueue();
    const processor = new ChannelMessageProcessor(createMockRuntime("你好世界"), registry, new InMemoryMessageDeduplicator(), outboundQueue);

    await processor.process(normalizedMessage());

    expect(outboundQueue.messages).toHaveLength(1);
    expect(outboundQueue.messages[0]).toMatchObject({
      tenantId: "t1",
      channel: ChannelType.Api,
      content: "你好世界"
    });
  });

  it("should throw when channel is not registered", async () => {
    const processor = new ChannelMessageProcessor(
      createMockRuntime("x"),
      new ChannelRegistry(),
      new InMemoryMessageDeduplicator(),
      new InMemoryOutboundQueue()
    );

    await expect(processor.process(normalizedMessage({ channel: ChannelType.WechatOfficial }))).rejects.toThrow(/not registered/);
  });

  it("should not mark message completed when outbound enqueue fails", async () => {
    const registry = new ChannelRegistry();
    registry.register(createMockAdapter(ChannelType.Api));
    const dedup = new InMemoryMessageDeduplicator();
    const failingQueue: OutboundMessageQueue = {
      enqueue: async () => {
        throw new Error("enqueue failed");
      }
    };
    const processor = new ChannelMessageProcessor(createMockRuntime("ok"), registry, dedup, failingQueue);

    await expect(processor.process(normalizedMessage())).rejects.toThrow(/enqueue failed/);

    expect(await dedup.isCompleted(normalizedMessage())).toBe(false);
  });

  it("should allow different messages in one session to reach Runtime", async () => {
    let active = 0;
    let maxActive = 0;
    const registry = new ChannelRegistry();
    registry.register(createMockAdapter(ChannelType.Api));
    const outboundQueue = new InMemoryOutboundQueue();
    const runtime = {
      handleMessage: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;
        return { reply: "ok", state: {} };
      }
    } as unknown as RuntimeService;
    const processor = new ChannelMessageProcessor(runtime, registry, new InMemoryMessageDeduplicator(), outboundQueue);

    await Promise.all([
      processor.process(normalizedMessage({ messageId: "m1", sessionId: "s1" })),
      processor.process(normalizedMessage({ messageId: "m2", sessionId: "s1" }))
    ]);

    expect(maxActive).toBe(2);
  });

  it("should not rerun Runtime when outbound send fails after inbound completion", async () => {
    let runtimeCalls = 0;
    const registry = new ChannelRegistry();
    registry.register(createMockAdapter(ChannelType.Api, async () => {
      throw new Error("send failed");
    }));
    const runtime = {
      handleMessage: async () => {
        runtimeCalls += 1;
        return { reply: "ok", state: {} };
      }
    } as unknown as RuntimeService;
    const outboundQueue = new InMemoryOutboundQueue();
    const dedup = new InMemoryMessageDeduplicator();
    const inboundProcessor = new ChannelMessageProcessor(runtime, registry, dedup, outboundQueue);
    const outboundProcessor = new OutboundMessageProcessor(registry);

    await inboundProcessor.process(normalizedMessage());
    expect(await dedup.isCompleted(normalizedMessage())).toBe(true);
    await expect(outboundProcessor.process(outboundQueue.messages[0]!)).rejects.toThrow(/send failed/);
    const duplicateResult = await inboundProcessor.process(normalizedMessage());

    expect(duplicateResult.skipped).toBe(true);
    expect(runtimeCalls).toBe(1);
  });
});
