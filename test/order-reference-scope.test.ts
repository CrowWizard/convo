import { describe, expect, it } from "vitest";
import { RuntimeService } from "../src/runtime/runtime.service.js";
import { FsmEngine } from "../src/fsm/fsm-engine.js";
import { FlowRegistry } from "../src/flow/flow-registry.js";
import { FlowStackManager } from "../src/stack/flow-stack-manager.js";
import { SlotManager } from "../src/slot/slot-manager.js";
import { InMemoryKnowledgeProvider } from "../src/knowledge/in-memory-knowledge-provider.js";
import { InMemoryConversationEventStore } from "../src/storage/postgres/conversation-event-store.js";
import { InMemoryFlowResultStore } from "../src/storage/postgres/flow-result-store.js";
import { InMemoryUserStore } from "../src/storage/postgres/user-store.js";
import { InMemorySessionStore } from "../src/storage/redis/session-store.js";
import { ToolExecutor } from "../src/tools/tool-executor.js";
import { ToolRegistry } from "../src/tools/tool-registry.js";
import { message } from "./helpers.js";

describe("Order reference execution scope", () => {
  it("does not execute an order tool without a scoped order reference", async () => {
    let calls = 0;
    const registry = new ToolRegistry();
    registry.register({
      name: "queryShipping",
      description: "test",
      schema: { parse: (input: unknown) => input } as never,
      execute: async () => { calls += 1; return { reply: "不应执行" }; }
    });
    const flow = {
      name: "query_shipping",
      intent: "query_shipping",
      initial_state: "query",
      states: { query: { tool: { name: "queryShipping", input: { orderId: "$slots.orderId" } }, terminal: false } }
    } as never;
    const events = new InMemoryConversationEventStore();
    const sessions = new InMemorySessionStore();
    const runtime = new RuntimeService({
      sessions,
      users: new InMemoryUserStore(),
      events,
      flowResults: new InMemoryFlowResultStore(),
      flows: new FlowRegistry([flow]),
      fsm: new FsmEngine(),
      stack: new FlowStackManager(),
      slots: new SlotManager(),
      knowledge: new InMemoryKnowledgeProvider(),
      tools: new ToolExecutor(registry),
      agent: { decide: async () => ({ decisions: [{ type: "start_flow", flowName: "query_shipping", intent: "query_shipping", confidence: 1, initialSlots: { orderId: "ORDER-1" } }] }) }
    });

    const result = await runtime.handleMessage(message("查询物流"));
    expect(result.reply).toContain("暂时无法处理");
    expect(calls).toBe(0);
    expect(events.events.some((event) => event.type === "tool_denied" && event.payload.code === "order_reference_scope_invalid")).toBe(true);
  });
});
