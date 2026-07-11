import { describe, expect, it } from "vitest";
import { DefaultAgentRuntime } from "../src/agent/default-agent-runtime.js";
import { loadFlowsFromDirectory } from "../src/flow/flow-loader.js";
import { FlowRegistry } from "../src/flow/flow-registry.js";
import { RuleBasedIntentRecognitionAdapter } from "../src/intent/rule-based-adapter.js";
import type { IntentRecognitionAdapter } from "../src/intent/intent-recognition-adapter.js";
import { StoreBackedTenantRuntimeConfigResolver } from "../src/runtime/tenant-runtime-config.js";
import { InMemoryTenantConfigStore } from "../src/tenant/tenant-config-store.js";
import { SlotManager } from "../src/slot/slot-manager.js";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { loadSkillsFromDirectory } from "../src/policy/skills/skill-loader.js";
import { SkillRegistry } from "../src/policy/skills/skill-registry.js";
import { SkillRuntime } from "../src/policy/skills/skill-runtime.js";
import { message, testIntentDefinition } from "./helpers.js";

describe("DefaultAgentRuntime", () => {
  it("continues active flow, starts recognized flow or replies", async () => {
    const flows = new FlowRegistry(await loadFlowsFromDirectory("flows"));
    const agent = new DefaultAgentRuntime(flows, testIntentAdapter(), new SlotManager());
    const incoming = message("我要退货");
    const session = createSessionState(incoming);
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });

    await expect(agent.decide(context)).resolves.toEqual({
      decisions: [{ type: "start_flow", flowName: "return_product", intent: "return_product", confidence: 0.9 }]
    });

    session.activeFlow = { flowName: "return_product", currentState: "collect_order", slots: {}, completed: false };
    await expect(agent.decide(context)).resolves.toEqual({ decisions: [{ type: "reply", reply: "请提供需要退货的订单号。" }] });
  });

  it("asks for missing slots without regex extraction", async () => {
    const flows = new FlowRegistry(await loadFlowsFromDirectory("flows"));
    const agent = new DefaultAgentRuntime(flows, testIntentAdapter(), new SlotManager());
    const incoming = message("AB-12345");
    const session = createSessionState(incoming);
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });

    session.activeFlow = { flowName: "return_product", currentState: "collect_order", slots: {}, completed: false };

    await expect(agent.decide(context)).resolves.toEqual({
      decisions: [{ type: "reply", reply: "请提供需要退货的订单号。" }]
    });
  });

  it("interrupts active flow when a different intent is detected", async () => {
    const flows = new FlowRegistry(await loadFlowsFromDirectory("flows"));
    const agent = new DefaultAgentRuntime(flows, testIntentAdapter(), new SlotManager());
    const incoming = message("我想查询物流，订单 AB-12345");
    const session = createSessionState(incoming);
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });

    session.activeFlow = {
      flowName: "return_product",
      currentState: "create_return",
      slots: { orderId: "AB-12345", email: "user@example.com" },
      completed: false
    };

    await expect(agent.decide(context)).resolves.toEqual({
      decisions: [
        {
          type: "interrupt_flow",
          fromFlowName: "return_product",
          toFlowName: "query_shipping",
          intent: "query_shipping",
          confidence: 0.9,
          currentFlowSlots: {},
          targetFlowSlots: {}
        }
      ]
    });
  });

  it("carries reply hint into interrupt_flow decisions", async () => {
    const flows = new FlowRegistry(await loadFlowsFromDirectory("flows"));
    const intents: IntentRecognitionAdapter = {
      recognize: async () => ({
        intent: "query_shipping",
        confidence: 1,
        replyHint: { text: "我先帮您查物流，发下订单号哈。", slot: "orderId" }
      })
    };
    const agent = new DefaultAgentRuntime(flows, intents, new SlotManager());
    const incoming = message("我想查询物流");
    const session = createSessionState(incoming);
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });

    session.activeFlow = {
      flowName: "return_product",
      currentState: "create_return",
      slots: { orderId: "AB-12345", email: "user@example.com" },
      completed: false
    };

    await expect(agent.decide(context)).resolves.toEqual({
      decisions: [
        {
          type: "interrupt_flow",
          fromFlowName: "return_product",
          toFlowName: "query_shipping",
          intent: "query_shipping",
          confidence: 1,
          currentFlowSlots: {},
          targetFlowSlots: {},
          replyHint: { text: "我先帮您查物流，发下订单号哈。", slot: "orderId" }
        }
      ]
    });
  });

  it("asks for missing slot when no extractor matches", async () => {
    const flows = new FlowRegistry(await loadFlowsFromDirectory("flows"));
    const agent = new DefaultAgentRuntime(flows, testIntentAdapter(), new SlotManager());
    const incoming = message("user@example.com");
    const session = createSessionState(incoming);
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });

    session.activeFlow = { flowName: "return_product", currentState: "collect_order", slots: {}, completed: false };

    await expect(agent.decide(context)).resolves.toEqual({
      decisions: [{ type: "reply", reply: "请提供需要退货的订单号。" }]
    });
  });

  it("clears invalid active flow before routing the current message", async () => {
    const flows = new FlowRegistry(await loadFlowsFromDirectory("flows"));
    const agent = new DefaultAgentRuntime(flows, testIntentAdapter(), new SlotManager());
    const incoming = message("我要退货");
    const session = createSessionState(incoming);
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });

    session.activeFlow = { flowName: "missing_flow", currentState: "start", slots: {}, completed: false };

    await expect(agent.decide(context)).resolves.toEqual({
      decisions: [
        { type: "clear_active_flow", reason: "missing_flow:missing_flow" },
        { type: "start_flow", flowName: "return_product", intent: "return_product", confidence: 0.9 }
      ]
    });
  });

  it("carries recognized slots into start_flow decisions", async () => {
    const flows = new FlowRegistry(await loadFlowsFromDirectory("flows"));
    const intents: IntentRecognitionAdapter = {
      recognize: async () => ({ intent: "query_product", confidence: 1, data: { product_spec: "claude" } })
    };
    const agent = new DefaultAgentRuntime(flows, intents, new SlotManager());
    const incoming = message("claude 有么");
    const session = createSessionState(incoming);
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });

    await expect(agent.decide(context)).resolves.toEqual({
      decisions: [{
        type: "start_flow",
        flowName: "query_product",
        intent: "query_product",
        confidence: 1,
        initialSlots: { product_spec: "claude" }
      }]
    });
  });

  it("lets a high-risk price policy override a broader recognized flow", async () => {
    const flows = new FlowRegistry(await loadFlowsFromDirectory("flows"));
    const intents: IntentRecognitionAdapter = {
      recognize: async () => ({ intent: "query_product", confidence: 1 })
    };
    const skills = new SkillRuntime(new SkillRegistry(await loadSkillsFromDirectory("conversation-skills")));
    const agent = new DefaultAgentRuntime(flows, intents, new SlotManager(), undefined, "客服 010", skills);
    const incoming = message("这个还能便宜点吗");
    const session = createSessionState(incoming);
    const context = createRuntimeContext(
      incoming,
      session,
      { id: "user-1", tenantId: "tenant-1", profile: {} },
      {
        id: "tenant-1",
        settings: {
          conversationSkillPolicies: {
            priceNegotiation: { strategy: "fixed_price", requiredSubject: false }
          }
        }
      }
    );

    await expect(agent.decide(context)).resolves.toMatchObject({
      decisions: [{ type: "reply", reply: expect.stringContaining("不能直接承诺额外优惠") }],
      policy: { primarySkill: "price-negotiation", action: "hold_price" }
    });
  });

  it("interrupts an active flow for a configured price evaluation flow", async () => {
    const flows = new FlowRegistry([
      ...(await loadFlowsFromDirectory("flows")),
      {
        name: "merchant_price_evaluation",
        intent: "merchant_price_evaluation",
        initial_state: "collect_condition",
        states: {
          collect_condition: { slot: "pricing_condition", prompt: "请提供评估条件。", terminal: false }
        }
      }
    ]);
    const skills = new SkillRuntime(new SkillRegistry(await loadSkillsFromDirectory("conversation-skills")));
    const agent = new DefaultAgentRuntime(
      flows,
      { recognize: async () => undefined },
      new SlotManager(),
      undefined,
      "客服 010",
      skills
    );
    const incoming = message("这个价格能优惠吗");
    const session = createSessionState(incoming);
    session.activeFlow = {
      flowName: "return_product",
      currentState: "collect_order",
      slots: {},
      completed: false
    };
    const context = createRuntimeContext(
      incoming,
      session,
      { id: "user-1", tenantId: "tenant-1", profile: {} },
      {
        id: "tenant-1",
        settings: {
          conversationSkillPolicies: {
            priceNegotiation: {
              strategy: "business_evaluation",
              targetIntent: "merchant_price_evaluation",
              requiredSubject: false
            }
          }
        }
      }
    );

    await expect(agent.decide(context)).resolves.toMatchObject({
      decisions: [{
        type: "interrupt_flow",
        fromFlowName: "return_product",
        toFlowName: "merchant_price_evaluation",
        intent: "merchant_price_evaluation"
      }],
      policy: { action: "request_business_evaluation" }
    });
  });

  it("uses sales customer chat when intent is unknown", async () => {
    const flows = new FlowRegistry(await loadFlowsFromDirectory("flows"));
    const intents: IntentRecognitionAdapter = { recognize: async () => undefined };
    const agent = new DefaultAgentRuntime(flows, intents, new SlotManager(), {
      reply: async () => "我在的，可以先帮您介绍产品功能和价格方案。"
    });
    const incoming = message("你是机器人么");
    const session = createSessionState(incoming);
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });

    await expect(agent.decide(context)).resolves.toEqual({
      decisions: [{ type: "reply", reply: "我在的，可以先帮您介绍产品功能和价格方案。" }]
    });
  });

  it("uses configured sales agent name when chat provider is unavailable", async () => {
    const flows = new FlowRegistry(await loadFlowsFromDirectory("flows"));
    const intents: IntentRecognitionAdapter = { recognize: async () => undefined };
    const agent = new DefaultAgentRuntime(flows, intents, new SlotManager(), undefined, "客服 011");
    const incoming = message("你是机器人么");
    const session = createSessionState(incoming);
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });

    await expect(agent.decide(context)).resolves.toEqual({
      decisions: [{ type: "reply", reply: "亲，客服 011在的，想看产品参数、价格还是使用问题都可以直接问我" }]
    });
  });

  it("passes tenant agent persona to sales customer chat", async () => {
    const store = new InMemoryTenantConfigStore();
    store.tenants.set("tenant-1", {
      id: "tenant-1",
      name: "汪总灭鼠服务",
      status: "active",
      settings: { businessContext: "主营商铺灭鼠和上门勘察服务。" }
    });
    store.agents.set("tenant-1", {
      tenantId: "tenant-1",
      agentId: "sales-900",
      displayName: "客服 900",
      personaPrompt: "只用极简风回答。",
      isDefault: true,
      status: "active",
      settings: {}
    });
    const resolver = new StoreBackedTenantRuntimeConfigResolver(store);
    const agent = new DefaultAgentRuntime(resolver, new SlotManager(), {
      reply: async (_text, _context, salesAgent) =>
        `${salesAgent?.name}:${salesAgent?.personaPrompt}:${salesAgent?.businessContext}`
    });
    const incoming = message("你是谁");
    const session = createSessionState(incoming);
    const context = createRuntimeContext(incoming, session, { id: "user-1", tenantId: "tenant-1", profile: {} });

    await expect(agent.decide(context)).resolves.toEqual({
      decisions: [{ type: "reply", reply: "客服 900:只用极简风回答。:主营商铺灭鼠和上门勘察服务。" }]
    });
  });
});

function testIntentAdapter(): RuleBasedIntentRecognitionAdapter {
  return new RuleBasedIntentRecognitionAdapter([
    testIntentDefinition("return_product", ["退货", "退款"]),
    testIntentDefinition("query_shipping", ["物流", "快递", "运单"])
  ]);
}
