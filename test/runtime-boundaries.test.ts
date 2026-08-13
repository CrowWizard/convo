import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { InMemoryTenantConfigStore } from "../src/tenant/tenant-config-store.js";
import { InMemoryConversationEventStore } from "../src/storage/postgres/conversation-event-store.js";
import { InMemoryFlowResultStore } from "../src/storage/postgres/flow-result-store.js";
import { InMemoryUserStore } from "../src/storage/postgres/user-store.js";
import { InMemorySessionStore } from "../src/storage/redis/session-store.js";
import { ContextBuilder } from "../src/runtime/context-builder.js";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { SessionUserMismatchError, TenantNotActiveError } from "../src/runtime/runtime-errors.js";
import { ResponseRenderer } from "../src/runtime/response-renderer.js";
import { EventRecorder } from "../src/runtime/event-recorder.js";
import { ActionExecutor } from "../src/runtime/action-executor.js";
import { ToolLoop } from "../src/runtime/tool-loop.js";
import { StateTracker } from "../src/runtime/state-tracker.js";
import { StoreBackedTenantRuntimeConfigResolver } from "../src/runtime/tenant-runtime-config.js";
import { FlowRegistry } from "../src/flow/flow-registry.js";
import { FsmEngine } from "../src/fsm/fsm-engine.js";
import { FlowStackManager } from "../src/stack/flow-stack-manager.js";
import { SlotManager } from "../src/slot/slot-manager.js";
import { InMemoryKnowledgeProvider } from "../src/knowledge/in-memory-knowledge-provider.js";
import { ToolRegistry } from "../src/tools/tool-registry.js";
import { ToolExecutor } from "../src/tools/tool-executor.js";
import { DefaultToolPolicy } from "../src/tools/tool-policy.js";
import type { FlowDefinition } from "../src/flow/flow-types.js";
import { message } from "./helpers.js";

describe("Runtime pipeline boundaries", () => {
  it("builds RuntimeContext and injects user signal before policy decisions", async () => {
    const incoming = message("最低还能便宜点吗");
    const context = await new ContextBuilder({
      sessions: new InMemorySessionStore(),
      users: new InMemoryUserStore()
    }).build(incoming);

    expect(context.session.id).toBe(incoming.sessionId);
    expect(context.temp.userSignal?.signals).toEqual(expect.arrayContaining(["price_objection"]));
  });

  it("rejects a session reused by another user", async () => {
    const sessions = new InMemorySessionStore();
    const original = createSessionState(message("首次", { userId: "user-a", sessionId: "shared-session" }));
    await sessions.saveSession(original);

    await expect(new ContextBuilder({ sessions, users: new InMemoryUserStore() }).build(
      message("继续", { userId: "user-b", sessionId: "shared-session" })
    )).rejects.toBeInstanceOf(SessionUserMismatchError);
  });

  it("does not query dialogue without a valid conversation id", async () => {
    const events = new InMemoryConversationEventStore();
    const listRecentDialogue = vi.spyOn(events, "listRecentDialogue");
    const context = await new ContextBuilder({
      sessions: new InMemorySessionStore(),
      users: new InMemoryUserStore(),
      events
    }).build(message("首次咨询"));

    expect(listRecentDialogue).not.toHaveBeenCalled();
    expect(context.temp.customerChatContext).toMatchObject({ history: [], historyStatus: "empty" });
  });

  it("keeps in-memory dialogue filtering, limit and ordering consistent", async () => {
    const events = new InMemoryConversationEventStore();
    const conversationId = "55555555-5555-4555-8555-555555555555";
    await recordTestEvent(events, "tenant-1", conversationId, "message_received", { message: "第一条" });
    await recordTestEvent(events, "tenant-1", conversationId, "policy_decided", { message: "非对话事件" });
    await recordTestEvent(events, "tenant-2", conversationId, "reply_sent", { reply: "跨租户" });
    await recordTestEvent(events, "tenant-1", "66666666-6666-4666-8666-666666666666", "reply_sent", {
      reply: "跨会话"
    });
    await recordTestEvent(events, "tenant-1", conversationId, "reply_sent", { reply: "第二条" });
    await recordTestEvent(events, "tenant-1", conversationId, "message_received", { message: "第三条" });

    await expect(events.listRecentDialogue({ tenantId: "tenant-1", conversationId, limit: 2 })).resolves.toEqual([
      expect.objectContaining({ role: "assistant", content: "第二条" }),
      expect.objectContaining({ role: "user", content: "第三条" })
    ]);
  });

  it("loads only matching dialogue and builds a safe customer chat state", async () => {
    const conversationId = "11111111-1111-4111-8111-111111111111";
    const incoming = message("继续说", { tenantId: "tenant-1", sessionId: "session-with-history" });
    const sessions = new InMemorySessionStore();
    const session = createSessionState(incoming);
    session.metadata.conversationId = conversationId;
    session.slots = {
      service_need: "灭鼠",
      service_address: "敏感地址",
      email: "secret@example.com",
      count: 2,
      nested: { secret: true }
    };
    session.activeFlow = {
      flowName: "service_quote",
      currentState: "collect_need",
      slots: { contact_info: "13800000000", urgent: true },
      completed: false
    };
    session.referenceState!.entities = [
      referenceEntity("service", "商铺灭鼠", "low"),
      referenceEntity("order", "订单 A001", "medium"),
      referenceEntity("contact", "13800000000", "high")
    ];
    await sessions.saveSession(session);
    const events = new InMemoryConversationEventStore();
    await recordTestEvent(events, "tenant-1", conversationId, "message_received", { message: "上一问" });
    await recordTestEvent(events, "tenant-1", conversationId, "policy_decided", { message: "不可见" });
    await recordTestEvent(events, "tenant-1", conversationId, "reply_sent", { reply: "上一答" });
    await recordTestEvent(events, "tenant-2", conversationId, "message_received", { message: "跨租户" });
    await recordTestEvent(events, "tenant-1", "22222222-2222-4222-8222-222222222222", "reply_sent", {
      reply: "跨会话"
    });
    await recordTestEvent(events, "tenant-1", conversationId, "message_received", { message: "" });

    const context = await new ContextBuilder({ sessions, users: new InMemoryUserStore(), events }).build(incoming);

    expect(context.temp.customerChatContext).toEqual({
      history: [
        { role: "user", content: "上一问" },
        { role: "assistant", content: "上一答" }
      ],
      state: {
        activeFlow: { flowName: "service_quote", currentState: "collect_need" },
        slots: { service_need: "灭鼠", count: 2, urgent: true },
        references: [
          { kind: "service", display: "商铺灭鼠" },
          { kind: "order", display: "订单 A001" }
        ],
        userSignal: {
          signals: ["slot_answer"],
          userMood: "neutral",
          isInterruptingActiveFlow: false,
          isAnsweringActiveSlot: true
        }
      },
      historyStatus: "available"
    });
  });

  it("omits flow-declared high sensitivity slots from chat context", async () => {
    const incoming = message("继续", { sessionId: "dynamic-sensitive" });
    const sessions = new InMemorySessionStore();
    const session = createSessionState(incoming);
    session.slots = { customer_mobile: "13800000000", quantity: 3 };
    await sessions.saveSession(session);
    const flows = new FlowRegistry([{
      name: "sensitive_flow",
      intent: "sensitive_flow",
      initial_state: "collect",
      states: {
        collect: { slot: "customer_mobile", slotPolicy: { sensitivity: "high" }, terminal: false }
      }
    }]);

    const context = await new ContextBuilder({
      sessions,
      users: new InMemoryUserStore(),
      flows
    }).build(incoming);

    expect(context.temp.customerChatContext?.state?.slots).toEqual({ quantity: 3 });
  });

  it("keeps the newest history within item and total character budgets", async () => {
    const conversationId = "33333333-3333-4333-8333-333333333333";
    const incoming = message("本轮", { sessionId: "budget-session" });
    const sessions = new InMemorySessionStore();
    const session = createSessionState(incoming);
    session.metadata.conversationId = conversationId;
    await sessions.saveSession(session);
    const events = new InMemoryConversationEventStore();

    for (let index = 0; index < 14; index += 1) {
      await recordTestEvent(events, "tenant-1", conversationId, "message_received", {
        message: `${String(index).padStart(2, "0")}:${"x".repeat(1_300)}\r\n`
      });
    }

    const context = await new ContextBuilder({ sessions, users: new InMemoryUserStore(), events }).build(incoming);
    const history = context.temp.customerChatContext?.history ?? [];

    expect(history).toHaveLength(6);
    expect(history.every((item) => item.content.length === 1_200)).toBe(true);
    expect(history.map((item) => item.content.slice(0, 2))).toEqual(["08", "09", "10", "11", "12", "13"]);
    expect(history.reduce((total, item) => total + item.content.length, 0)).toBe(7_200);
  });

  it("degrades when dialogue loading fails without exposing query details", async () => {
    const conversationId = "44444444-4444-4444-8444-444444444444";
    const incoming = message("继续", { sessionId: "failed-history" });
    const sessions = new InMemorySessionStore();
    const session = createSessionState(incoming);
    session.metadata.conversationId = conversationId;
    await sessions.saveSession(session);
    const events = new InMemoryConversationEventStore();
    vi.spyOn(events, "listRecentDialogue").mockRejectedValue(new Error("包含数据库参数和消息正文"));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const context = await new ContextBuilder({ sessions, users: new InMemoryUserStore(), events }).build(incoming);

    expect(context.temp.customerChatContext).toMatchObject({ history: [], historyStatus: "unavailable" });
    expect(errorLog).toHaveBeenCalledWith("[ContextBuilder] 历史读取失败，已降级:", "Error");
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("数据库参数");
    errorLog.mockRestore();
  });

  it("rejects inactive tenants before creating session state", async () => {
    const sessions = new InMemorySessionStore();
    const store = new InMemoryTenantConfigStore();
    const builder = new ContextBuilder({
      sessions,
      users: new InMemoryUserStore(),
      tenantRuntime: new StoreBackedTenantRuntimeConfigResolver(store)
    });
    const incoming = message("你好", { tenantId: "missing-tenant" });

    await expect(builder.build(incoming)).rejects.toBeInstanceOf(TenantNotActiveError);
    await expect(sessions.loadSession("missing-tenant", incoming.sessionId)).resolves.toBeUndefined();
  });

  it("uses the production tenant intent adapter for side-effect-free recognition", async () => {
    const store = new InMemoryTenantConfigStore();
    store.tenants.set("tenant-1", {
      id: "tenant-1",
      name: "测试租户",
      status: "active",
      settings: {adapterBinding: "rule", businessContext: "测试业务"}
    });
    store.intents.set("tenant-1", {
      tenantId: "tenant-1",
      version: 1,
      projectDescription: "测试业务",
      publishedAt: new Date(),
      intents: [{
        intentCode: "service_price_inquiry",
        name: "价格咨询",
        description: "询问价格",
        keywords: ["收费"],
        examples: ["怎么收费"],
        dataAttributes: []
      }]
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const resolver = new StoreBackedTenantRuntimeConfigResolver(store, {
      intentoModel: "configured-model",
      intentoApiKey: "configured-key"
    });

    await expect(resolver.recognizeIntent("tenant-1", "怎么收费")).resolves.toMatchObject({
      intent: "service_price_inquiry",
      confidence: 0.95,
      source: "rule"
    });
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("renders templates, slot placeholders and safe tool reply decisions", () => {
    const incoming = message("开始");
    const session = createSessionState(incoming);
    session.slots.customer_last_name = "王";
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });
    const renderer = new ResponseRenderer({ safeToolFallbackReply: "工具回复已降级。" });

    expect(renderer.renderTemplate("我是{{agentName}}", { agentName: "客服 A" })).toBe("我是客服 A");
    expect(renderer.renderReply("$slots.customer_last_name总，您好。", context)).toBe("王总，您好。");
    expect(renderer.checkToolResultForReply({ reply: "给您优惠到 1 元，保证当天发。" })).toMatchObject({
      action: "safe_fallback",
      reply: "工具回复已降级。",
      usedToolReply: false
    });
  });

  it("records events with stable conversation ids and expands state updates", async () => {
    const events = new InMemoryConversationEventStore();
    const recorder = new EventRecorder({ events });
    const incoming = message("开始");
    const context = createRuntimeContext(
      incoming,
      createSessionState(incoming),
      { id: "user-1", tenantId: "tenant-1", profile: {} }
    );

    await recorder.record(context, "message_received", { channel: "test", message: "开始" });
    await recorder.recordStateUpdate(context, {
      changes: [{ path: "session.slots.order_id", source: "message", slotName: "order_id" }],
      slotUpdates: [{ flowName: null, slots: { order_id: "A001" } }],
      customerLastNameCollected: false,
      onlyCustomerLastName: false
    });

    expect(events.events.map((event) => event.type)).toEqual(["message_received", "slot_updated", "state_updated"]);
    expect(new Set(events.events.map((event) => event.conversationId)).size).toBe(1);
    expect(context.session.metadata.conversationId).toBe(events.events[0]?.conversationId);
    expect(new Set(events.events.map((event) => event.payload.turnId)).size).toBe(1);
  });

  it("adds decision ids to policy events and keeps turn ordering traceable", async () => {
    const events = new InMemoryConversationEventStore();
    const recorder = new EventRecorder({ events });
    const incoming = message("开始");
    const context = createRuntimeContext(
      incoming,
      createSessionState(incoming),
      { id: "user-1", tenantId: "tenant-1", profile: {} }
    );

    await recorder.record(context, "message_received", { message: "开始" });
    await recorder.recordPolicyDecision(context, { stage: "before_action", action: "answer_directly" });
    await recorder.record(context, "reply_sent", { reply: "收到" });

    expect(events.events.map((event) => event.type)).toEqual(["message_received", "policy_decided", "reply_sent"]);
    expect(events.events[1]?.payload.decisionId).toEqual(expect.any(String));
    expect(new Set(events.events.map((event) => event.payload.turnId)).size).toBe(1);
  });

  it("executes start_flow actions while keeping ToolLoop delegated", async () => {
    const flow: FlowDefinition = {
      name: "confirm_title",
      intent: "confirm_title",
      initial_state: "collect_name",
      states: {
        collect_name: { slot: "customer_last_name", prompt: "请问贵姓？", terminal: false }
      }
    };
    const events = new InMemoryConversationEventStore();
    const eventRecorder = new EventRecorder({ events });
    const responseRenderer = new ResponseRenderer();
    const incoming = message("开始");
    const session = createSessionState(incoming);
    session.slots.customer_last_name = "王";
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });
    const executor = new ActionExecutor({
      flows: new FlowRegistry([flow]),
      fsm: new FsmEngine(),
      stack: new FlowStackManager(),
      slots: new SlotManager(),
      knowledge: new InMemoryKnowledgeProvider(),
      eventRecorder,
      responseRenderer,
      runActiveFlow: async (_flow, runtimeContext) => `active:${String(runtimeContext.session.activeFlow?.slots.customer_last_name)}`
    });

    const reply = await executor.executePlan({
      decisions: [{ type: "start_flow", flowName: flow.name, intent: flow.intent, confidence: 1 }]
    }, context);

    expect(reply).toBe("active:王");
    expect(context.session.activeFlow).toMatchObject({ flowName: flow.name, slots: { customer_last_name: "王" } });
    expect(events.events.map((event) => event.type)).toEqual(["intent_detected", "flow_started", "slot_updated"]);
  });

  it("runs tool states through ToolLoop and records after-tool policy decisions", async () => {
    const flow: FlowDefinition = {
      name: "tool_flow",
      intent: "tool_intent",
      initial_state: "call_tool",
      states: {
        call_tool: {
          tool: {
            name: "replyTool",
            input: {
              query: "$slots.service_need $slots.service_region",
              count: "$slots.count",
              omitted: "$slots.service_need $slots.missing"
            }
          },
          terminal: false
        }
      }
    };
    const fsm = new FsmEngine();
    const stack = new FlowStackManager();
    const slots = new SlotManager();
    const flows = new FlowRegistry([flow]);
    const registry = new ToolRegistry();
    let receivedInput: unknown;
    registry.register({
      name: "replyTool",
      description: "测试回复工具",
      schema: z.object({
        query: z.string(),
        count: z.number(),
        omitted: z.string().optional()
      }),
      execute: async (input) => {
        receivedInput = input;
        return { reply: "工具确认完成。" };
      }
    });
    const tools = new ToolExecutor(registry);
    const events = new InMemoryConversationEventStore();
    const eventRecorder = new EventRecorder({ events });
    const context = createRuntimeContext(
      message("开始"),
      createSessionState(message("开始")),
      { id: "user-1", tenantId: "tenant-1", profile: {} }
    );
    fsm.startFlow(flow, context.session);
    context.session.activeFlow!.slots = { service_need: "灭蟑螂", service_region: "上海浦东", count: 2 };
    const loop = new ToolLoop({
      fsm,
      stack,
      tools,
      toolPolicy: new DefaultToolPolicy(tools),
      stateTracker: new StateTracker({ slots, flows, tenantRuntime: undefined }),
      eventRecorder,
      responseRenderer: new ResponseRenderer(),
      flowResults: new InMemoryFlowResultStore(),
      recordToolPolicyDecision: async (runtimeContext, toolName, action, usedToolReply, legacyToolReplyUsed) => {
        await eventRecorder.recordPolicyDecision(runtimeContext, {
          stage: "after_tool",
          toolName,
          action,
          usedToolReply,
          legacyToolReplyUsed
        });
      }
    });

    const reply = await loop.runActiveFlow(flow, context);

    expect(reply).toBe("工具确认完成。");
    expect(receivedInput).toEqual({ query: "灭蟑螂 上海浦东", count: 2 });
    expect(context.temp.toolAttempted).toBe(true);
    expect(context.temp.toolResults.replyTool).toMatchObject({ reply: "工具确认完成。" });
    expect(events.events.map((event) => event.type)).toEqual([
      "state_transition",
      "tool_called",
      "tool_completed",
      "state_updated",
      "policy_decided"
    ]);
    expect(events.events.find((event) => event.type === "tool_called")?.payload.toolCallId).toEqual(expect.any(String));
    expect(events.events.find((event) => event.type === "tool_completed")?.payload.toolCallId)
      .toBe(events.events.find((event) => event.type === "tool_called")?.payload.toolCallId);
    expect(events.events.at(-1)?.payload).toMatchObject({
      stage: "after_tool",
      action: "answer_directly",
      usedToolReply: true,
      legacyToolReplyUsed: true
    });
  });
});

function referenceEntity(
  kind: "service" | "order" | "contact",
  display: string,
  sensitivity: "low" | "medium" | "high"
) {
  return {
    id: `${kind}-${sensitivity}`,
    kind,
    stableKey: `internal-${display}`,
    display,
    attributes: { internal: true },
    source: { origin: "user" as const },
    sensitivity,
    createdAt: "2026-08-13T00:00:00.000Z",
    lastMentionedAt: "2026-08-13T00:00:00.000Z"
  };
}

async function recordTestEvent(
  events: InMemoryConversationEventStore,
  tenantId: string,
  conversationId: string,
  type: Parameters<InMemoryConversationEventStore["record"]>[0]["type"],
  payload: Record<string, unknown>
): Promise<void> {
  await events.record({ tenantId, conversationId, userId: "user-1", sessionId: "session-1", type, payload });
}
