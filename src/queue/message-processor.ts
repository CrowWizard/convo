import { randomUUID } from "node:crypto";
import type { ChannelRegistry } from "../channels/registry.js";
import type { RuntimeService } from "../runtime/runtime.service.js";
import { toIncomingMessage, type NormalizedIncomingMessage, type OutboundMessage } from "../types/channel.js";
import type { MessageDeduplicator } from "./message-deduplicator.js";
import type { OutboundMessageQueue } from "./message-queue.js";
import { InMemorySessionLock, type SessionLock } from "./session-lock.js";

export class ChannelMessageProcessor {
  public constructor(
    private readonly runtime: RuntimeService,
    private readonly channels: ChannelRegistry,
    private readonly deduplicator: MessageDeduplicator,
    private readonly outboundQueue: OutboundMessageQueue,
    private readonly sessionLock: SessionLock = new InMemorySessionLock()
  ) {}

  public async process(message: NormalizedIncomingMessage): Promise<{ skipped: boolean }> {
    return this.sessionLock.runExclusive(message, () => this.processLocked(message));
  }

  private async processLocked(message: NormalizedIncomingMessage): Promise<{ skipped: boolean }> {
    if (await this.deduplicator.isCompleted(message)) {
      console.log("[ChannelMessageProcessor] skipped completed message", message);
      return { skipped: true };
    }

    console.log("[ChannelMessageProcessor] runtime handling message", message);
    const response = await this.runtime.handleMessage(toIncomingMessage(message));
    const adapter = this.channels.get(message.channel);

    if (adapter === undefined) {
      throw new Error(`Channel adapter is not registered: ${message.channel}`);
    }

    const outbound = this.toOutboundMessage(message, response.reply);
    console.log("[ChannelMessageProcessor] enqueueing outbound message", { inbound: message, outbound });
    await this.outboundQueue.enqueue(outbound);
    await this.deduplicator.markCompleted(message);
    console.log("[ChannelMessageProcessor] marked inbound message completed", { inbound: message, outbound });
    return { skipped: false };
  }

  private toOutboundMessage(message: NormalizedIncomingMessage, content: string): OutboundMessage {
    const externalConversationId = message.metadata.externalConversationId;

    return {
      id: randomUUID(),
      tenantId: message.tenantId,
      channel: message.channel,
      externalConversationId: typeof externalConversationId === "string" ? externalConversationId : message.sessionId,
      content,
      createdAt: new Date().toISOString()
    };
  }
}
