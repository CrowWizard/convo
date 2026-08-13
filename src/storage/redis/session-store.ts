import type { Redis } from "ioredis";
import { sessionStateSchema, type SessionState } from "../../runtime/runtime-context.js";

export interface SessionStore {
  loadSession(tenantId: string, sessionId: string): Promise<SessionState | undefined>;
  saveSession(session: SessionState): Promise<void>;
  deleteSession(tenantId: string, sessionId: string): Promise<void>;
}

function sessionKey(tenantId: string, sessionId: string): string {
  return `tenant:${tenantId}:session:${sessionId}`;
}

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

export class RedisSessionStore implements SessionStore {
  public constructor(private readonly redis: Redis, private readonly ttlSeconds = SESSION_TTL_SECONDS) {}

  public async loadSession(tenantId: string, sessionId: string): Promise<SessionState | undefined> {
    const raw = await this.redis.get(sessionKey(tenantId, sessionId));

    if (raw === null) {
      return undefined;
    }

    const parsed: unknown = JSON.parse(raw);
    return sessionStateSchema.parse(parsed);
  }

  public async saveSession(session: SessionState): Promise<void> {
    await this.redis.set(sessionKey(session.tenantId, session.id), JSON.stringify(session), "EX", this.ttlSeconds);
  }

  public async deleteSession(tenantId: string, sessionId: string): Promise<void> {
    await this.redis.del(sessionKey(tenantId, sessionId));
  }
}

export class InMemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, SessionState>();
  private readonly expiresAt = new Map<string, number>();

  public constructor(private readonly ttlMs = SESSION_TTL_SECONDS * 1000) {}

  public async loadSession(tenantId: string, sessionId: string): Promise<SessionState | undefined> {
    const key = sessionKey(tenantId, sessionId);
    if ((this.expiresAt.get(key) ?? 0) <= Date.now()) {
      this.sessions.delete(key);
      this.expiresAt.delete(key);
      return undefined;
    }
    return this.sessions.get(key);
  }

  public async saveSession(session: SessionState): Promise<void> {
    this.sessions.set(sessionKey(session.tenantId, session.id), sessionStateSchema.parse(session));
    this.expiresAt.set(sessionKey(session.tenantId, session.id), Date.now() + this.ttlMs);
  }

  public async deleteSession(tenantId: string, sessionId: string): Promise<void> {
    this.sessions.delete(sessionKey(tenantId, sessionId));
    this.expiresAt.delete(sessionKey(tenantId, sessionId));
  }
}
