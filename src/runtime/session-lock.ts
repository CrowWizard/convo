import { randomUUID } from "node:crypto";
import { createRedisClient } from "../storage/redis/redis-client.js";

export type RuntimeSessionKey = { tenantId: string; sessionId: string };

export interface RuntimeSessionLock {
  runExclusive<T>(key: RuntimeSessionKey, task: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export class InMemoryRuntimeSessionLock implements RuntimeSessionLock {
  private readonly locks = new Map<string, Promise<void>>();

  public async runExclusive<T>(key: RuntimeSessionKey, task: () => Promise<T>): Promise<T> {
    const lockKey = `${key.tenantId}:${key.sessionId}`;
    const previous = this.locks.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    const chained = previous.catch(() => undefined).then(() => current);
    this.locks.set(lockKey, chained);
    try {
      await previous.catch(() => undefined);
      return await task();
    } finally {
      release();
      if (this.locks.get(lockKey) === chained) this.locks.delete(lockKey);
    }
  }

  public async close(): Promise<void> {}
}

export class RedisRuntimeSessionLock implements RuntimeSessionLock {
  private readonly redis;

  public constructor(
    redisUrl: string,
    private readonly lockTtlMs = 30_000,
    private readonly retryDelayMs = 50
  ) {
    this.redis = createRedisClient(redisUrl);
  }

  public async runExclusive<T>(key: RuntimeSessionKey, task: () => Promise<T>): Promise<T> {
    const redisKey = `runtime-session:lock:${key.tenantId}:${key.sessionId}`;
    const token = randomUUID();
    await this.acquire(redisKey, token);
    const renewal = setInterval(() => { void this.renew(redisKey, token); }, Math.max(1_000, Math.floor(this.lockTtlMs / 3)));
    renewal.unref?.();
    try {
      return await task();
    } finally {
      clearInterval(renewal);
      await this.release(redisKey, token);
    }
  }

  public async close(): Promise<void> { this.redis.disconnect(); }

  private async acquire(key: string, token: string): Promise<void> {
    while ((await this.redis.set(key, token, "PX", this.lockTtlMs, "NX")) !== "OK") {
      await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
    }
  }

  private async renew(key: string, token: string): Promise<void> {
    await this.redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end", 1, key, token, String(this.lockTtlMs));
  }

  private async release(key: string, token: string): Promise<void> {
    await this.redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, key, token);
  }
}
