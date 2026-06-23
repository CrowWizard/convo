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

export class RedisSessionStore implements SessionStore {
  public constructor(private readonly redis: Redis) {}

  public async loadSession(tenantId: string, sessionId: string): Promise<SessionState | undefined> {
    const raw = await this.redis.get(sessionKey(tenantId, sessionId));

    if (raw === null) {
      return undefined;
    }

    const parsed: unknown = JSON.parse(raw);
    return sessionStateSchema.parse(parsed);
  }

  public async saveSession(session: SessionState): Promise<void> {
    await this.redis.set(sessionKey(session.tenantId, session.id), JSON.stringify(session));
  }

  public async deleteSession(tenantId: string, sessionId: string): Promise<void> {
    await this.redis.del(sessionKey(tenantId, sessionId));
  }
}

export class InMemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, SessionState>();

  public async loadSession(tenantId: string, sessionId: string): Promise<SessionState | undefined> {
    return this.sessions.get(sessionKey(tenantId, sessionId));
  }

  public async saveSession(session: SessionState): Promise<void> {
    this.sessions.set(sessionKey(session.tenantId, session.id), sessionStateSchema.parse(session));
  }

  public async deleteSession(tenantId: string, sessionId: string): Promise<void> {
    this.sessions.delete(sessionKey(tenantId, sessionId));
  }
}
