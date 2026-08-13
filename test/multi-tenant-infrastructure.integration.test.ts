import "dotenv/config";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresProductCatalog } from "../src/catalog/postgres-product-catalog.js";
import { createDatabase } from "../src/db/drizzle.js";
import { products, tenants, users } from "../src/db/schema/index.js";
import { createSessionState } from "../src/runtime/runtime-context.js";
import { PostgresUserStore } from "../src/storage/postgres/user-store.js";
import { createRedisClient } from "../src/storage/redis/redis-client.js";
import { RedisSessionStore } from "../src/storage/redis/session-store.js";
import type { IncomingMessage } from "../src/types/message.js";

const runIntegration = process.env.RUN_INFRA_INTEGRATION === "1";
const suite = runIntegration ? describe : describe.skip;

suite("真实基础设施多租户隔离", () => {
  const suffix = randomUUID();
  const tenantA = `infra-tenant-a-${suffix}`;
  const tenantB = `infra-tenant-b-${suffix}`;
  const sharedUserId = `shared-user-${suffix}`;
  const sharedProductId = `shared-product-${suffix}`;
  const sharedSessionId = `shared-session-${suffix}`;
  const databaseUrl = process.env.DATABASE_URL ?? "postgres://integration-disabled";
  const redisUrl = process.env.REDIS_URL ?? "redis://integration-disabled";
  const database = createDatabase(databaseUrl);
  const redis = createRedisClient(redisUrl, {retryStrategy: () => null});
  const userStore = new PostgresUserStore(database.db);
  const productCatalog = new PostgresProductCatalog(database.db);
  const sessionStore = new RedisSessionStore(redis);

  beforeAll(async () => {
    await redis.connect();
    await database.db.insert(tenants).values([
      {id: tenantA, name: tenantA},
      {id: tenantB, name: tenantB}
    ]);
  });

  afterAll(async () => {
    await Promise.all([
      sessionStore.deleteSession(tenantA, sharedSessionId),
      sessionStore.deleteSession(tenantB, sharedSessionId)
    ]);
    await database.db.delete(products).where(and(
      eq(products.id, sharedProductId),
      eq(products.tenantId, tenantA)
    ));
    await database.db.delete(products).where(and(
      eq(products.id, sharedProductId),
      eq(products.tenantId, tenantB)
    ));
    await database.db.delete(users).where(and(eq(users.id, sharedUserId), eq(users.tenantId, tenantA)));
    await database.db.delete(users).where(and(eq(users.id, sharedUserId), eq(users.tenantId, tenantB)));
    await database.db.delete(tenants).where(eq(tenants.id, tenantA));
    await database.db.delete(tenants).where(eq(tenants.id, tenantB));
    redis.disconnect();
    await database.client.end();
  });

  it("PostgreSQL 允许同 ID 跨租户共存且查询互不串租户", async () => {
    await userStore.getOrCreateUser(tenantA, sharedUserId);
    await userStore.getOrCreateUser(tenantB, sharedUserId);
    await database.db.update(users).set({profile: {owner: "A"}})
      .where(and(eq(users.id, sharedUserId), eq(users.tenantId, tenantA)));
    await database.db.update(users).set({profile: {owner: "B"}})
      .where(and(eq(users.id, sharedUserId), eq(users.tenantId, tenantB)));

    await database.db.insert(products).values([
      productRow(tenantA, sharedProductId, "租户 A 商品"),
      productRow(tenantB, sharedProductId, "租户 B 商品")
    ]);

    await expect(userStore.getOrCreateUser(tenantA, sharedUserId)).resolves.toMatchObject({
      tenantId: tenantA,
      profile: {owner: "A"}
    });
    await expect(userStore.getOrCreateUser(tenantB, sharedUserId)).resolves.toMatchObject({
      tenantId: tenantB,
      profile: {owner: "B"}
    });
    await expect(productCatalog.getById(tenantA, sharedProductId)).resolves.toMatchObject({
      tenantId: tenantA,
      name: "租户 A 商品"
    });
    await expect(productCatalog.getById(tenantB, sharedProductId)).resolves.toMatchObject({
      tenantId: tenantB,
      name: "租户 B 商品"
    });
  });

  it("Redis 使用 tenantId 隔离相同 sessionId，删除一个租户不影响另一个", async () => {
    const sessionA = createSessionState(message(tenantA, sharedUserId, sharedSessionId));
    const sessionB = createSessionState(message(tenantB, sharedUserId, sharedSessionId));
    sessionA.slots.owner = "A";
    sessionB.slots.owner = "B";

    await sessionStore.saveSession(sessionA);
    await sessionStore.saveSession(sessionB);

    await expect(sessionStore.loadSession(tenantA, sharedSessionId)).resolves.toMatchObject({
      tenantId: tenantA,
      slots: {owner: "A"}
    });
    await expect(sessionStore.loadSession(tenantB, sharedSessionId)).resolves.toMatchObject({
      tenantId: tenantB,
      slots: {owner: "B"}
    });

    await sessionStore.deleteSession(tenantA, sharedSessionId);

    await expect(sessionStore.loadSession(tenantA, sharedSessionId)).resolves.toBeUndefined();
    await expect(sessionStore.loadSession(tenantB, sharedSessionId)).resolves.toMatchObject({slots: {owner: "B"}});
  });
});

function productRow(tenantId: string, id: string, name: string) {
  return {
    tenantId,
    id,
    category: "integration-test",
    name,
    spec: "shared-spec",
    description: "多租户隔离集成测试数据",
    price: "1",
    stock: "1",
    attributes: {source: tenantId}
  };
}

function message(tenantId: string, userId: string, sessionId: string): IncomingMessage {
  return {tenantId, userId, sessionId, channel: "integration-test", message: "test", metadata: {}};
}
