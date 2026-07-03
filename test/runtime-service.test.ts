import { describe, expect, it } from "vitest";
import { createTestRuntime, message } from "./helpers.js";
import { DefaultAgentRuntime } from "../src/agent/default-agent-runtime.js";
import { FsmEngine } from "../src/fsm/fsm-engine.js";
import type { FlowDefinition } from "../src/flow/flow-types.js";
import { FlowRegistry } from "../src/flow/flow-registry.js";
import { InMemoryKnowledgeProvider } from "../src/knowledge/in-memory-knowledge-provider.js";
import { SlotManager } from "../src/slot/slot-manager.js";
import { FlowStackManager } from "../src/stack/flow-stack-manager.js";
import { InMemoryConversationEventStore } from "../src/storage/postgres/conversation-event-store.js";
import { InMemoryFlowResultStore } from "../src/storage/postgres/flow-result-store.js";
import { InMemoryUserStore } from "../src/storage/postgres/user-store.js";
import { InMemorySessionStore } from "../src/storage/redis/session-store.js";
import { InMemoryTenantConfigStore } from "../src/tenant/tenant-config-store.js";
import { ToolExecutor } from "../src/tools/tool-executor.js";
import { ToolRegistry } from "../src/tools/tool-registry.js";
import { RuntimeService } from "../src/runtime/runtime.service.js";
import { StoreBackedTenantRuntimeConfigResolver } from "../src/runtime/tenant-runtime-config.js";
import type { AgentRuntime } from "../src/agent/agent-runtime.js";

describe("RuntimeService", () => {
  it("recognizes intent and prompts for missing slot", async () => {
    const { runtime } = await createTestRuntime();

    await expect(runtime.handleMessage(message("我要退货"))).resolves.toMatchObject({ reply: "请提供需要退货的订单号。" });
  });

  it("persists session state after intent recognition", async () => {
    const { runtime, sessions } = await createTestRuntime();
    const reply = await runtime.handleMessage(message("我要退货"));
    const state = reply.state as { activeFlow: { flowName: string } | null };

    expect(state.activeFlow?.flowName).toBe("return_product");
    const session = await sessions.loadSession("tenant-1", "session-1");
    expect(session?.activeFlow?.flowName).toBe("return_product");
  });

  it("applies initial slots after starting a flow", async () => {
    const { runtime, sessions } = await createTestRuntime();

    await runtime.handleMessage(message("Claude 有么"));
    const session = await sessions.loadSession("tenant-1", "session-1");

    expect(session?.activeFlow?.flowName).toBe("query_product");
    expect(session?.activeFlow?.slots.product_spec).toBe("claude");
    expect(session?.slots.product_spec).toBe("claude");
  });

  it("returns product results immediately when product spec is recognized", async () => {
    const { runtime } = await createTestRuntime();

    const result = await runtime.handleMessage(message("Claude 有么"));

    expect(result.reply).toContain("Claude 测试通道");
    expect(result.reply).not.toContain("请问您需要哪个模型通道");
  });

  it("replies to greetings", async () => {
    const { runtime } = await createTestRuntime();

    const result = await runtime.handleMessage(message("你好"));

    expect(result.reply).toContain("你好，我们提供 Claude/GPT/Gemini/Seedance/CCMAX 等 AI API 通道");
  });

  it("rejects unknown or disabled tenants before creating sessions", async () => {
    const { runtime, sessions } = createTenantRuntime();

    await expect(runtime.handleMessage(message("你好", { tenantId: "missing" }))).rejects.toThrow(/Tenant is not active/);
    await expect(runtime.handleMessage(message("你好", { tenantId: "disabled" }))).rejects.toThrow(/Tenant is not active/);

    await expect(sessions.loadSession("missing", "session-1")).resolves.toBeUndefined();
    await expect(sessions.loadSession("disabled", "session-1")).resolves.toBeUndefined();
  });

  it("isolates same user and session ids across tenants", async () => {
    const { runtime } = createTenantRuntime();

    const first = await runtime.handleMessage(message("你好", { tenantId: "tenant-a", userId: "same", sessionId: "same" }));
    const second = await runtime.handleMessage(message("你好", { tenantId: "tenant-b", userId: "same", sessionId: "same" }));

    expect(first.reply).toContain("租户 A 问候");
    expect(second.reply).toContain("租户 B 问候");
  });

  it("uses the latest published flow for new sessions and keeps old sessions on their starting version", async () => {
    const { runtime, store } = createTenantRuntime({ includeVersionedReturnFlow: true });

    const oldSession = await runtime.handleMessage(message("我要退货", { tenantId: "tenant-a", sessionId: "old" }));
    expect(oldSession.reply).toContain("旧版订单号？");
    expect((oldSession.state.activeFlow as { flowVersion: number }).flowVersion).toBe(1);

    store.flows.push({
      tenantId: "tenant-a",
      flowName: "return_product",
      version: 2,
      definition: returnProductFlowV2,
      publishedAt: new Date()
    });

    const newSession = await runtime.handleMessage(message("我要退货", { tenantId: "tenant-a", sessionId: "new" }));
    expect(newSession.reply).toContain("新版订单号？");
    expect((newSession.state.activeFlow as { flowVersion: number }).flowVersion).toBe(2);

    const oldContinued = await runtime.handleMessage(message("继续", { tenantId: "tenant-a", sessionId: "old" }));
    expect(oldContinued.reply).toContain("旧版订单号？");
    expect((oldContinued.state.activeFlow as { flowVersion: number }).flowVersion).toBe(1);
  });

  it("renders slot placeholders in flow prompts", async () => {
    const flow: FlowDefinition = {
      name: "confirm_title",
      intent: "confirm_title",
      initial_state: "collect_name",
      states: {
        collect_name: { slot: "customer_last_name", next: "confirm_details", terminal: false },
        confirm_details: { slot: "confirmation", prompt: "$slots.customer_last_name总，我跟您确认一下，可以吗？", terminal: false }
      }
    };
    const flows = new FlowRegistry([flow]);
    const slots = new SlotManager();
    const agent: AgentRuntime = {
      decide: async () => ({
        decisions: [{
          type: "start_flow",
          flowName: flow.name,
          intent: flow.intent,
          confidence: 1,
          initialSlots: { customer_last_name: "王" }
        }]
      })
    };
    const runtime = new RuntimeService({
      sessions: new InMemorySessionStore(),
      users: new InMemoryUserStore(),
      events: new InMemoryConversationEventStore(),
      flowResults: new InMemoryFlowResultStore(),
      flows,
      fsm: new FsmEngine(),
      stack: new FlowStackManager(),
      slots,
      knowledge: new InMemoryKnowledgeProvider(),
      tools: new ToolExecutor(new ToolRegistry()),
      agent
    });

    await expect(runtime.handleMessage(message("开始"))).resolves.toMatchObject({
      reply: "王总，我跟您确认一下，可以吗？"
    });
  });

  it("answers identity questions without starting a business flow", async () => {
    const { runtime } = createTenantRuntime();

    const result = await runtime.handleMessage(message("你是谁", { tenantId: "tenant-a" }));

    expect(result.reply).toBe("我是客服 A");
    expect((result.state as { activeFlow: unknown }).activeFlow).toBeNull();
  });

  it("appends last-name collection prompt to business replies", async () => {
    const { runtime } = createTenantRuntime();

    const result = await runtime.handleMessage(message("你好", { tenantId: "tenant-a" }));

    expect(result.reply).toContain("租户 A 问候");
    expect(result.reply).toContain("顺便问下老板贵姓？");
  });

  it("stores customer last name from short replies", async () => {
    const { runtime, sessions } = createTenantRuntime();

    const result = await runtime.handleMessage(message("我姓王", { tenantId: "tenant-a" }));
    const session = await sessions.loadSession("tenant-a", "session-1");

    expect(result.reply).toBe("王总，后面我就这样称呼您。");
    expect(session?.slots.customer_last_name).toBe("王");
  });

  it("keeps service test context after collecting title, address, place type and area", async () => {
    const { runtime, sessions } = createServiceRuntime();

    const first = await runtime.handleMessage(message("我这边有很多老鼠，我要预约上门服务", { tenantId: "tenant-service" }));
    expect(first.reply).toContain("请发一下服务地址");
    expect(first.reply).toContain("顺便问下老板贵姓？");
    expect(first.reply).not.toContain("请问需要处理哪类问题");

    const second = await runtime.handleMessage(message("免贵姓孟，灭鼠、灭蟑螂。两个", { tenantId: "tenant-service" }));
    expect(second.reply).toContain("请发一下服务地址");
    expect(second.reply).not.toContain("顺便问下老板贵姓？");

    const third = await runtime.handleMessage(message("全通金融谷3楼 310", { tenantId: "tenant-service" }));
    expect(third.reply).toContain("请问是住宅、餐饮店、办公室、仓库");
    expect(third.reply).not.toContain("服务地址");

    const fourth = await runtime.handleMessage(message("公司", { tenantId: "tenant-service" }));
    expect(fourth.reply).toContain("大概面积是多少平方米");

    const fifth = await runtime.handleMessage(message("30 平方米", { tenantId: "tenant-service" }));
    expect(fifth.reply).toContain("您希望什么时候上门");
    expect(fifth.reply).not.toContain("地址");

    const session = await sessions.loadSession("tenant-service", "session-1");
    expect(session?.slots.customer_last_name).toBe("孟");
    expect(session?.activeFlow?.slots).toMatchObject({
      service_need: "灭鼠、灭蟑螂",
      service_address: "全通金融谷3楼 310",
      place_type: "公司",
      area_size: "30平方米"
    });
    expect(session?.metadata.customerLastNamePromptAsked).toBe(true);
  });

  it("carries service inquiry context into appointment and later price follow-up", async () => {
    const { runtime, sessions } = createServiceRuntime();

    const inquiry = await runtime.handleMessage(message("免贵姓母，家里厨房很多蟑螂，你们可以上门服务么", {
      tenantId: "tenant-service"
    }));
    expect(inquiry.reply).toContain("灭蟑螂");

    const appointment = await runtime.handleMessage(message("预约", { tenantId: "tenant-service" }));
    expect(appointment.reply).toContain("请发一下服务地址");
    expect(appointment.reply).not.toContain("请问需要处理哪类问题");

    const address = await runtime.handleMessage(message("浦东新区，高桥小区301", { tenantId: "tenant-service" }));
    expect(address.reply).toContain("大概面积是多少平方米");
    expect(address.reply).not.toContain("住宅、餐饮店");

    const area = await runtime.handleMessage(message("60", { tenantId: "tenant-service" }));
    expect(area.reply).toContain("您希望什么时候上门");

    await runtime.handleMessage(message("明天早上 10点", { tenantId: "tenant-service" }));
    const done = await runtime.handleMessage(message("13000000001", { tenantId: "tenant-service" }));
    expect(done.reply).toContain("面积 60平方米");

    const price = await runtime.handleMessage(message("价格多少", { tenantId: "tenant-service" }));
    expect(price.reply).toContain("灭蟑螂");
    expect(price.reply).not.toContain("您想咨询哪类服务");

    const session = await sessions.loadSession("tenant-service", "session-1");
    expect(session?.slots).toMatchObject({
      customer_last_name: "母",
      service_need: "灭蟑螂",
      service_address: "浦东新区，高桥小区301",
      place_type: "住宅",
      area_size: "60平方米",
      expected_visit_time: "明天早上 10点",
      contact_info: "13000000001"
    });
  });
});

function createTenantRuntime(options: { includeVersionedReturnFlow?: boolean } = {}): {
  runtime: RuntimeService;
  sessions: InMemorySessionStore;
  store: InMemoryTenantConfigStore;
} {
  const store = new InMemoryTenantConfigStore();
  store.tenants.set("tenant-a", { id: "tenant-a", name: "租户 A", status: "active", settings: { brand: "A" } });
  store.tenants.set("tenant-b", { id: "tenant-b", name: "租户 B", status: "active", settings: { brand: "B" } });
  store.tenants.set("disabled", { id: "disabled", name: "禁用租户", status: "disabled", settings: {} });
  store.agents.set("tenant-a", defaultAgent("tenant-a", "客服 A"));
  store.agents.set("tenant-b", defaultAgent("tenant-b", "客服 B"));
  store.flows.push(publishedFlow("tenant-a", greetingFlow("租户 A 问候"), 1));
  store.flows.push(publishedFlow("tenant-b", greetingFlow("租户 B 问候"), 1));

  if (options.includeVersionedReturnFlow === true) {
    store.flows.push(publishedFlow("tenant-a", returnProductFlowV1, 1));
  }

  const sessions = new InMemorySessionStore();
  const slots = new SlotManager();
  const tenantRuntime = new StoreBackedTenantRuntimeConfigResolver(store);

  return {
    runtime: new RuntimeService({
      sessions,
      users: new InMemoryUserStore(),
      events: new InMemoryConversationEventStore(),
      flowResults: new InMemoryFlowResultStore(),
      flows: new FlowRegistry(),
      fsm: new FsmEngine(),
      stack: new FlowStackManager(),
      slots,
      knowledge: new InMemoryKnowledgeProvider(),
      tools: new ToolExecutor(new ToolRegistry()),
      agent: new DefaultAgentRuntime(tenantRuntime, slots),
      tenantRuntime
    }),
    sessions,
    store
  };
}

function defaultAgent(tenantId: string, displayName: string) {
  return {
    tenantId,
    agentId: "default",
    displayName,
    personaPrompt: "",
    isDefault: true,
    status: "active",
    settings: {}
  };
}

function publishedFlow(tenantId: string, definition: FlowDefinition, version: number) {
  return {
    tenantId,
    flowName: definition.name,
    version,
    definition,
    publishedAt: new Date()
  };
}

function greetingFlow(reply: string): FlowDefinition {
  return {
    name: "greeting",
    intent: "greeting",
    initial_state: "done",
    states: {
      done: { terminal: true, prompt: reply }
    }
  };
}

const returnProductFlowV1: FlowDefinition = {
  name: "return_product",
  intent: "return_product",
  initial_state: "collect_order",
  states: {
    collect_order: { slot: "orderId", prompt: "旧版订单号？", terminal: false }
  }
};

const returnProductFlowV2: FlowDefinition = {
  name: "return_product",
  intent: "return_product",
  initial_state: "collect_order",
  states: {
    collect_order: { slot: "orderId", prompt: "新版订单号？", terminal: false }
  }
};

function createServiceRuntime(): { runtime: RuntimeService; sessions: InMemorySessionStore } {
  const inquiryFlow: FlowDefinition = {
    name: "service_inquiry",
    intent: "service_inquiry",
    initial_state: "ask_service_need",
    states: {
      ask_service_need: {
        slot: "service_need",
        next: "answer_inquiry",
        prompt: "您想咨询哪类服务？比如灭鼠、灭蟑螂、灭蚊蝇，或者直接说现场遇到的问题。",
        terminal: false
      },
      answer_inquiry: {
        prompt: "我们先按您说的“$slots.service_need”帮您看服务范围、报价方式和注意事项。病虫防治服务通常需要结合地区、场所类型和面积确认。您如果需要预约，我可以继续帮您登记上门信息。",
        terminal: true
      }
    }
  };
  const flow: FlowDefinition = {
    name: "service_request",
    intent: "service_request",
    initial_state: "ask_service_need",
    states: {
      ask_service_need: {
        slot: "service_need",
        next: "ask_address",
        prompt: "请问需要处理哪类问题？比如鼠、蟑螂、蚊、蝇，或者多个一起处理。",
        terminal: false
      },
      ask_address: {
        slot: "service_address",
        next: "ask_place_type",
        prompt: "请发一下服务地址或所在城市区域，我们先确认是否在服务范围内。",
        terminal: false
      },
      ask_place_type: {
        slot: "place_type",
        next: "ask_area",
        prompt: "请问是住宅、餐饮店、办公室、仓库，还是其他场所？",
        terminal: false
      },
      ask_area: {
        slot: "area_size",
        next: "ask_visit_time",
        prompt: "大概面积是多少平方米？方便判断用量和报价。",
        terminal: false
      },
      ask_visit_time: {
        slot: "expected_visit_time",
        next: "ask_contact",
        prompt: "您希望什么时候上门？可以发具体日期或时间段。",
        terminal: false
      },
      ask_contact: {
        slot: "contact_info",
        next: "done",
        prompt: "麻烦留一个联系方式，方便师傅确认上门安排。",
        terminal: false
      },
      done: {
        prompt: "好的，已记录您的上门需求：问题 $slots.service_need，地址 $slots.service_address，场所 $slots.place_type，面积 $slots.area_size，期望时间 $slots.expected_visit_time，联系方式 $slots.contact_info。",
        terminal: true
      }
    }
  };
  const store = new InMemoryTenantConfigStore();
  store.tenants.set("tenant-service", { id: "tenant-service", name: "服务租户", status: "active", settings: {} });
  store.agents.set("tenant-service", defaultAgent("tenant-service", "客服 S"));
  store.flows.push(publishedFlow("tenant-service", inquiryFlow, 1));
  store.flows.push(publishedFlow("tenant-service", flow, 1));
  const sessions = new InMemorySessionStore();
  const slots = new SlotManager();
  const tenantRuntime = new StoreBackedTenantRuntimeConfigResolver(store);
  const agent: AgentRuntime = {
    decide: async (context) => {
      if (context.session.activeFlow !== undefined) {
        return new DefaultAgentRuntime(tenantRuntime, slots).decide(context);
      }

      if (/预约|安排|上门处理|下单/.test(context.message.message)) {
        return {
          decisions: [{ type: "start_flow", flowName: "service_request", intent: "service_request", confidence: 1 }]
        };
      }

      return {
        decisions: [{ type: "start_flow", flowName: "service_inquiry", intent: "service_inquiry", confidence: 1 }]
      };
    }
  };

  return {
    runtime: new RuntimeService({
      sessions,
      users: new InMemoryUserStore(),
      events: new InMemoryConversationEventStore(),
      flowResults: new InMemoryFlowResultStore(),
      flows: new FlowRegistry(),
      fsm: new FsmEngine(),
      stack: new FlowStackManager(),
      slots,
      knowledge: new InMemoryKnowledgeProvider(),
      tools: new ToolExecutor(new ToolRegistry()),
      agent,
      tenantRuntime
    }),
    sessions
  };
}
