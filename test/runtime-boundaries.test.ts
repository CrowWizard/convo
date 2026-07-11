import { describe, expect, it } from "vitest";
import { z } from "zod";
import { InMemoryTenantConfigStore } from "../src/tenant/tenant-config-store.js";
import { InMemoryConversationEventStore } from "../src/storage/postgres/conversation-event-store.js";
import { InMemoryFlowResultStore } from "../src/storage/postgres/flow-result-store.js";
import { InMemoryUserStore } from "../src/storage/postgres/user-store.js";
import { InMemorySessionStore } from "../src/storage/redis/session-store.js";
import { ContextBuilder } from "../src/runtime/context-builder.js";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { TenantNotActiveError } from "../src/runtime/runtime-errors.js";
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
