import { randomUUID } from "node:crypto";
import type { NormalizedIncomingMessage } from "../types/channel.js";
import { createRedisClient } from "../storage/redis/redis-client.js";

export interface SessionLock {
  runExclusive<T>(message: NormalizedIncomingMessage, task: () => Promise<T>): Promise<T>;
}

export class InMemorySessionLock implements SessionLock {
  private readonly locks = new Map<string, Promise<void>>();

  public async runExclusive<T>(message: NormalizedIncomingMessage, task: () => Promise<T>): Promise<T> {
    const key = this.keyFor(message);
    const previous = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.catch(() => undefined).then(() => current);

    this.locks.set(key, chained);
    void chained.finally(() => {
      if (this.locks.get(key) === chained) {
        this.locks.delete(key);
      }
    });

    await previous.catch(() => undefined);

    try {
      return await task();
    } finally {
      release();
    }
  }

  private keyFor(message: NormalizedIncomingMessage): string {
    return `${message.tenantId}:${message.channel}:${message.sessionId}`;
  }
}

export class RedisSessionLock implements SessionLock {
  private readonly redis;

  public constructor(
    redisUrl: string,
    private readonly lockTtlMs = 30_000,
    private readonly retryDelayMs = 50
  ) {
    this.redis = createRedisClient(redisUrl);
  }

  public async runExclusive<T>(message: NormalizedIncomingMessage, task: () => Promise<T>): Promise<T> {
    const key = `channel-session:lock:${message.tenantId}:${message.channel}:${message.sessionId}`;
    const token = randomUUID();
    await this.acquire(key, token);
    const renewal = setInterval(() => {
      void this.renew(key, token);
    }, Math.max(1_000, Math.floor(this.lockTtlMs / 3)));
    renewal.unref?.();

    try {
      return await task();
    } finally {
      clearInterval(renewal);
      await this.release(key, token);
    }
  }

  public async close(): Promise<void> {
    this.redis.disconnect();
  }

  private async acquire(key: string, token: string): Promise<void> {
    while ((await this.redis.set(key, token, "PX", this.lockTtlMs, "NX")) !== "OK") {
      await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
    }
  }

  private async renew(key: string, token: string): Promise<void> {
    await this.redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end",
      1,
      key,
      token,
      String(this.lockTtlMs)
    );
  }

  private async release(key: string, token: string): Promise<void> {
    await this.redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      1,
      key,
      token
    );
  }
}
