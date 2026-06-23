import { createHash, randomUUID } from "node:crypto";
import { Queue, type JobsOptions } from "bullmq";
import {
  normalizedIncomingMessageSchema,
  outboundMessageSchema,
  type NormalizedIncomingMessage,
  type OutboundMessage
} from "../types/channel.js";

export interface IncomingMessageQueue {
  enqueue(message: NormalizedIncomingMessage): Promise<void>;
}

export interface OutboundMessageQueue {
  enqueue(message: OutboundMessage): Promise<void>;
}

export class BullMqIncomingMessageQueue implements IncomingMessageQueue {
  private readonly queue: Queue<NormalizedIncomingMessage>;

  public constructor(redisUrl: string, queueName = "incoming-channel-messages") {
    this.queue = new Queue<NormalizedIncomingMessage>(queueName, { connection: { url: redisUrl } });
  }

  public async enqueue(message: NormalizedIncomingMessage): Promise<void> {
    const normalized = normalizedIncomingMessageSchema.parse(message);
    const options: JobsOptions = {
      jobId: this.jobIdFor(normalized),
      attempts: 3,
      backoff: { type: "exponential", delay: 1_000 },
      removeOnComplete: true,
      removeOnFail: false
    };

    await this.queue.add("incoming-message", normalized, options);
  }

  public async close(): Promise<void> {
    await this.queue.close();
  }

  private jobIdFor(message: NormalizedIncomingMessage): string {
    const key = `${message.tenantId}:${message.channel}:${message.messageId}`;
    return `incoming-${createHash("sha256").update(key).digest("hex")}-${randomUUID()}`;
  }
}

export class BullMqOutboundMessageQueue implements OutboundMessageQueue {
  private readonly queue: Queue<OutboundMessage>;

  public constructor(redisUrl: string, queueName = "outbound-channel-messages") {
    this.queue = new Queue<OutboundMessage>(queueName, { connection: { url: redisUrl } });
  }

  public async enqueue(message: OutboundMessage): Promise<void> {
    const outbound = outboundMessageSchema.parse(message);
    const options: JobsOptions = {
      jobId: outbound.id,
      attempts: 3,
      backoff: { type: "exponential", delay: 1_000 },
      removeOnComplete: true,
      removeOnFail: false
    };

    console.log("[OutboundMessageQueue] enqueue outbound message", { outbound, options });
    await this.queue.add("outbound-message", outbound, options);
  }

  public async close(): Promise<void> {
    await this.queue.close();
  }
}
