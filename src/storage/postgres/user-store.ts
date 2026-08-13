import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "../../db/drizzle.js";
import { users } from "../../db/schema/index.js";
import type { UserState } from "../../runtime/runtime-context.js";

export interface UserStore {
  getOrCreateUser(tenantId: string, userId: string): Promise<UserState>;
}

export class PostgresUserStore implements UserStore {
  public constructor(private readonly db: AppDatabase) {}

  public async getOrCreateUser(tenantId: string, userId: string): Promise<UserState> {
    const existing = await this.db.select().from(users).where(and(eq(users.id, userId), eq(users.tenantId, tenantId))).limit(1);
    const user = existing[0];

    if (user !== undefined) {
      return { id: user.id, tenantId: user.tenantId, profile: user.profile };
    }

    await this.db.insert(users).values({ id: userId, tenantId, profile: {} }).onConflictDoNothing();
    const created = await this.db.select().from(users)
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
      .limit(1);
    const createdUser = created[0];

    if (createdUser === undefined) {
      throw new Error(`用户创建失败: tenantId=${tenantId}, userId=${userId}`);
    }

    return { id: createdUser.id, tenantId: createdUser.tenantId, profile: createdUser.profile };
  }
}

export class InMemoryUserStore implements UserStore {
  private readonly users = new Map<string, UserState>();

  public async getOrCreateUser(tenantId: string, userId: string): Promise<UserState> {
    const key = `${tenantId}:${userId}`;
    const existing = this.users.get(key);

    if (existing !== undefined) {
      return existing;
    }

    const user: UserState = { id: userId, tenantId, profile: {} };
    this.users.set(key, user);
    return user;
  }
}
