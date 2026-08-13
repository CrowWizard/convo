import { describe, expect, it, vi } from "vitest";
import { EventRecorder } from "../src/runtime/event-recorder.js";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { InMemoryConversationEventStore } from "../src/storage/postgres/conversation-event-store.js";
import { InMemoryFlowResultStore } from "../src/storage/postgres/flow-result-store.js";
import { InMemorySessionStore } from "../src/storage/redis/session-store.js";
import { message } from "./helpers.js";

describe("Reference security and lifecycle", () => {
  it("redacts sensitive flow results", async () => {
    const store = new InMemoryFlowResultStore();
    await store.save({ tenantId: "t", conversationId: "c", userId: "u", flowName: "f", intent: "i", status: "completed", metadata: {}, slots: {
      service_address: "完整地址", contact_info: "13800000000", orderId: "ORDER-123456", service_need: "灭鼠"
    } });
    expect(store.records[0]?.slots).toEqual({ service_address: "已记录的信息", contact_info: "已记录的信息", orderId: "已记录的信息", service_need: "灭鼠" });
  });

  it("redacts phone, email and order-like ids from event text", async () => {
    const events = new InMemoryConversationEventStore();
    const incoming = message("电话 13800000000 邮箱 user@example.com 订单 ORDER-123456");
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: incoming.userId, tenantId: incoming.tenantId, profile: {} });
    await new EventRecorder({ events }).record(context, "message_received", { message: incoming.message });
    expect(JSON.stringify(events.events[0]?.payload)).not.toContain("13800000000");
    expect(JSON.stringify(events.events[0]?.payload)).not.toContain("user@example.com");
    expect(JSON.stringify(events.events[0]?.payload)).not.toContain("ORDER-123456");
  });

  it("expires in-memory sessions after TTL", async () => {
    vi.useFakeTimers();
    try {
      const store = new InMemorySessionStore(1_000);
      const session = createSessionState(message("hello"));
      await store.saveSession(session);
      vi.advanceTimersByTime(1_001);
      await expect(store.loadSession(session.tenantId, session.id)).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
