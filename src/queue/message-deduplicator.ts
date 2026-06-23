import type { NormalizedIncomingMessage } from "../types/channel.js";
import { createRedisClient } from "../storage/redis/redis-client.js";

export interface MessageDeduplicator {
  isCompleted(message: NormalizedIncomingMessage): Promise<boolean>;

  markCompleted(message: NormalizedIncomingMessage): Promise<void>;
}

export class InMemoryMessageDeduplicator implements MessageDeduplicator {
  private readonly keys = new Set<string>();

  public async isCompleted(message: NormalizedIncomingMessage): Promise<boolean> {
    return this.keys.has(this.keyFor(message));
  }

  public async markCompleted(message: NormalizedIncomingMessage): Promise<void> {
    this.keys.add(this.keyFor(message));
  }

  private keyFor(message: NormalizedIncomingMessage): string {
    return `${message.tenantId}:${message.channel}:${message.messageId}`;
  }
}

export class RedisMessageDeduplicator implements MessageDeduplicator {
  private readonly redis;

  public constructor(redisUrl: string, private readonly ttlSeconds = 60 * 60 * 24 * 30) {
    this.redis = createRedisClient(redisUrl);
  }

  public async isCompleted(message: NormalizedIncomingMessage): Promise<boolean> {
    return (await this.redis.exists(this.keyFor(message))) === 1;
  }

  public async markCompleted(message: NormalizedIncomingMessage): Promise<void> {
    await this.redis.set(this.keyFor(message), "completed", "EX", this.ttlSeconds);
  }

  public async close(): Promise<void> {
    this.redis.disconnect();
  }

  private keyFor(message: NormalizedIncomingMessage): string {
    return `channel-message:completed:${message.tenantId}:${message.channel}:${message.messageId}`;
  }
}
