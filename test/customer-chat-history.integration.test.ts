import "dotenv/config";
import {randomUUID} from "node:crypto";
import {and, eq, sql} from "drizzle-orm";
import {afterAll, beforeAll, describe, expect, it} from "vitest";
import {createDatabase} from "../src/db/drizzle.js";
import {conversationEvents, conversations, tenants, users} from "../src/db/schema/index.js";
import {PostgresConversationEventStore} from "../src/storage/postgres/conversation-event-store.js";

const runIntegration = process.env.RUN_INFRA_INTEGRATION === "1";
const suite = runIntegration ? describe : describe.skip;

suite("Customer Chat PostgreSQL 历史查询", () => {
  const suffix = randomUUID();
  const tenantId = `chat-history-${suffix}`;
  const otherTenantId = `chat-history-other-${suffix}`;
  const userId = `history-user-${suffix}`;
  const conversationId = randomUUID();
  const otherConversationId = randomUUID();
  const database = createDatabase(process.env.DATABASE_URL ?? "postgres://integration-disabled");
  const store = new PostgresConversationEventStore(database.db);

  beforeAll(async () => {
    await database.db.insert(tenants).values([
      {id: tenantId, name: tenantId},
      {id: otherTenantId, name: otherTenantId}
    ]);
    await database.db.insert(users).values([
      {tenantId, id: userId},
      {tenantId: otherTenantId, id: userId}
    ]);
    await database.db.insert(conversations).values([
      {id: conversationId, tenantId, userId, channel: "integration-test"},
      {id: otherConversationId, tenantId: otherTenantId, userId, channel: "integration-test"}
    ]);
    await insertEvents();
    await database.db.execute(sql`ANALYZE conversation_events`);
  });

  afterAll(async () => {
    await database.db.delete(conversationEvents).where(eq(conversationEvents.conversationId, conversationId));
    await database.db.delete(conversationEvents).where(eq(conversationEvents.conversationId, otherConversationId));
    await database.db.delete(conversations).where(eq(conversations.id, conversationId));
    await database.db.delete(conversations).where(eq(conversations.id, otherConversationId));
    await database.db.delete(users).where(and(eq(users.tenantId, tenantId), eq(users.id, userId)));
    await database.db.delete(users).where(and(eq(users.tenantId, otherTenantId), eq(users.id, userId)));
    await database.db.delete(tenants).where(eq(tenants.id, tenantId));
    await database.db.delete(tenants).where(eq(tenants.id, otherTenantId));
    await database.client.end();
  });

  it("严格过滤租户、会话、事件类型和空正文，并返回最新有效消息的正序结果", async () => {
    const history = await store.listRecentDialogue({tenantId, conversationId, limit: 12});

    expect(history).toHaveLength(12);
    expect(history.map((item) => item.content)).toEqual(
      Array.from({length: 12}, (_, index) => `有效消息 ${index + 9}`)
    );
    expect(history.map((item) => item.role)).toEqual(
      Array.from({length: 12}, (_, index) => (index % 2 === 0 ? "user" : "assistant"))
    );
    expect(history.every((item) => !item.content.includes("其他租户") && !item.content.includes("工具噪声"))).toBe(true);
  });

  it("EXPLAIN ANALYZE 使用历史查询部分复合索引且执行耗时受控", async () => {
    const rows = await database.client.unsafe(`
      EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      SELECT type, payload, created_at
      FROM conversation_events
      WHERE tenant_id = $1
        AND conversation_id = $2
        AND (
          (type = 'message_received' AND length(btrim(coalesce(payload->>'message', ''))) > 0)
          OR (type = 'reply_sent' AND length(btrim(coalesce(payload->>'reply', ''))) > 0)
        )
      ORDER BY created_at DESC, id DESC
      LIMIT 12
    `, [tenantId, conversationId]);
    const report = rows[0]?.["QUERY PLAN"]?.[0] as ExplainReport | undefined;
    const planText = JSON.stringify(report?.Plan ?? {});

    expect(planText).toContain("idx_conversation_events_dialogue_history");
    expect(report?.["Execution Time"]).toBeLessThan(100);
  });

  async function insertEvents(): Promise<void> {
    const baseTime = Date.now() - 60_000;
    const validEvents = Array.from({length: 20}, (_, index) => ({
      tenantId,
      conversationId,
      userId,
      sessionId: `session-${suffix}`,
      type: index % 2 === 0 ? "message_received" as const : "reply_sent" as const,
      payload: index % 2 === 0 ? {message: `有效消息 ${index + 1}`} : {reply: `有效消息 ${index + 1}`},
      createdAt: new Date(baseTime + index * 1_000)
    }));
    const noiseEvents = Array.from({length: 2_000}, (_, index) => ({
      tenantId,
      conversationId,
      userId,
      sessionId: `session-${suffix}`,
      type: "tool_called" as const,
      payload: {message: `工具噪声 ${index}`},
      createdAt: new Date(baseTime - index - 1)
    }));
    await database.db.insert(conversationEvents).values([
      ...validEvents,
      ...noiseEvents,
      {
        tenantId,
        conversationId,
        userId,
        sessionId: `session-${suffix}`,
        type: "message_received",
        payload: {message: "   "},
        createdAt: new Date(baseTime + 30_000)
      },
      {
        tenantId: otherTenantId,
        conversationId: otherConversationId,
        userId,
        sessionId: `other-session-${suffix}`,
        type: "message_received",
        payload: {message: "其他租户消息"},
        createdAt: new Date(baseTime + 40_000)
      }
    ]);
  }
});

type ExplainReport = {
  Plan?: Record<string, unknown>;
  "Execution Time"?: number;
};
