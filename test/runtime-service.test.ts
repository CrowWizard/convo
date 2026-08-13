import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createTestRuntime, message, testIntentDefinition } from "./helpers.js";
import { DefaultAgentRuntime } from "../src/agent/default-agent-runtime.js";
import { FsmEngine } from "../src/fsm/fsm-engine.js";
import type { FlowDefinition } from "../src/flow/flow-types.js";
import { FlowRegistry } from "../src/flow/flow-registry.js";
import { loadFlowsFromDirectory } from "../src/flow/flow-loader.js";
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
import type { TenantToolStore } from "../src/tools/tenant-tool-store.js";
import { RuntimeService } from "../src/runtime/runtime.service.js";
import { createSessionState } from "../src/runtime/runtime-context.js";
import { StoreBackedTenantRuntimeConfigResolver } from "../src/runtime/tenant-runtime-config.js";
import type { AgentPlan, AgentRuntime } from "../src/agent/agent-runtime.js";
import type { IntentRecognitionAdapter, ReplyHint } from "../src/intent/intent-recognition-adapter.js";
import { RuleBasedIntentRecognitionAdapter } from "../src/intent/rule-based-adapter.js";
import { InMemoryProductCatalog } from "../src/catalog/in-memory-product-catalog.js";
import { createProductTools } from "../src/tools/product-tools.js";

describe("RuntimeService", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("recognizes intent and prompts for missing slot", async () => {
    const { runtime } = await createTestRuntime();

    await expect(runtime.handleMessage(message("我要退货"))).resolves.toMatchObject({ reply: "请提供需要退货的订单号。" });
  });

  it("freezes automatic handling while a handoff is pending", async () => {
    const { runtime, sessions } = await createTestRuntime();
    const incoming = message("我要退货");
    const session = createSessionState(incoming);
    session.policyState.handoff = {
      status: "pending",
      reason: "commercial_evidence_conflict",
      requestedAt: new Date().toISOString()
    };
    await sessions.saveSession(session);

    const result = await runtime.handleMessage(incoming);

    expect(result.reply).toContain("等待人工确认");
    const saved = await sessions.loadSession("tenant-1", "session-1");
    expect(saved?.activeFlow).toBeUndefined();
  });

  it("allows non-commercial replies while a handoff is pending", async () => {
    const { runtime, sessions } = await createTestRuntime();
    const incoming = message("你们几点下班");
    const session = createSessionState(incoming);
    session.policyState.handoff = {
      status: "pending",
      reason: "commercial_evidence_conflict",
      requestedAt: new Date().toISOString(),
      freeze: { commercialDecision: true, generalConversation: false }
    };
    await sessions.saveSession(session);

    const result = await runtime.handleMessage(incoming);
    const saved = await sessions.loadSession("tenant-1", "session-1");

    expect(result.reply).toContain("商业结论还在等人工确认");
    expect(saved?.activeFlow).toBeUndefined();
  });

  it("keeps commercial freeze while a handoff is pending", async () => {
    const { runtime, sessions } = await createTestRuntime();
    const incoming = message("最低多少钱");
    const session = createSessionState(incoming);
    session.policyState.handoff = {
      status: "pending",
      reason: "commercial_evidence_conflict",
      requestedAt: new Date().toISOString(),
      freeze: { commercialDecision: true, generalConversation: false }
    };
    await sessions.saveSession(session);

    await expect(runtime.handleMessage(incoming)).resolves.toMatchObject({
      reply: expect.stringContaining("等待人工确认")
    });
  });

  it("records rhythm and stops repeating a slot question after avoidance", async () => {
    const { runtime, sessions } = await createTestRuntime();

    await runtime.handleMessage(message("我要退货"));
    const result = await runtime.handleMessage(message("先不说这个"));
    const saved = await sessions.loadSession("tenant-1", "session-1");

    expect(result.reply).toContain("先不急");
    expect(saved?.policyState.rhythm).toMatchObject({ lastUserSignal: "slot_avoidance" });
  });

  it("uses rhythm to shorten ordinary fallback and stop another question", async () => {
    const {runtime, sessions} = await createTestRuntime();
    const incoming = message("嗯");
    const session = createSessionState(incoming);
    session.policyState.rhythm = {
      botQuestionStreak: 2,
      botExplanationStreak: 1,
      userShortReplyStreak: 1,
      userAvoidanceStreak: 0,
      frictionScore: 0
    };
    await sessions.saveSession(session);

    const result = await runtime.handleMessage(incoming);

    expect(result.reply).not.toMatch(/[？?]/);
    expect(result.reply).not.toContain("请问");
    expect(result.reply.split(/[。！？!?]/).filter(Boolean)).toHaveLength(1);
  });

  it("executes skip_slot by advancing an optional slot without inventing a value", async () => {
    const {runtime, sessions, events, flows} = await createTestRuntime();
    const flow: FlowDefinition = {
      name: "optional_profile",
      intent: "optional_profile",
      initial_state: "collect_optional",
      states: {
        collect_optional: {
          terminal: false,
          slot: "optional_note",
          prompt: "请补充可选备注。",
          slotPolicy: {canSkip: true, required: false},
          next: "done"
        },
        done: {terminal: true, prompt: "可选信息已跳过，流程继续完成。"}
      }
    };
    flows.register(flow);
    const incoming = message("暂时没有");
    const session = createSessionState(incoming);
    session.activeFlow = {flowName: flow.name, currentState: "collect_optional", slots: {}, completed: false};
    session.flowStates[flow.name] = session.activeFlow;
    session.policyState.slots = {optional_note: {askCount: 3, ignoredCount: 2}};
    await sessions.saveSession(session);

    const result = await runtime.handleMessage(incoming);
    const saved = await sessions.loadSession("tenant-1", "session-1");

    expect(result.reply).toBe("可选信息已跳过，流程继续完成。");
    expect(saved?.activeFlow).toBeUndefined();
    expect(saved?.slots.optional_note).toBeUndefined();
    expect(saved?.policyState.skippedSlots).toMatchObject({
      "optional_profile:optional_note": {stateName: "collect_optional", skippedAt: expect.any(String)}
    });
    expect(events.events.some((event) => event.type === "tool_called")).toBe(false);
  });

  it("records safe supplemental facts during handoff without resuming commercial tools", async () => {
    const {runtime, sessions, events} = await createTestRuntime();
    const incoming = message("数量改成500个，颜色改成红色，规格A10");
    const session = createSessionState(incoming);
    session.policyState.handoff = {
      status: "pending",
      reason: "price_human_required",
      requestedAt: new Date().toISOString(),
      freeze: {commercialDecision: true, generalConversation: false}
    };
    await sessions.saveSession(session);

    const result = await runtime.handleMessage(incoming);
    const saved = await sessions.loadSession("tenant-1", "session-1");

    expect(result.reply).toContain("已经记录");
    expect(saved?.policyState.handoff).toMatchObject({
      supplementalFacts: {quantity: "500", color: "红色", specification: "A10"},
      supplementalFactsUpdatedAt: expect.any(String)
    });
    expect(events.events.some((event) => event.type === "tool_called")).toBe(false);
    expect(events.events.find((event) => event.type === "policy_decided")?.payload)
      .toMatchObject({primaryDecisionType: "pending_handoff_supplemental_facts", allowedTools: []});
  });

  it("does not record negated handoff facts and keeps only corrected values", async () => {
    const {runtime, sessions, events} = await createTestRuntime();
    const incoming = message("不要红色，数量不是500个，要600个，规格A10改成B20");
    const session = createSessionState(incoming);
    session.policyState.handoff = {
      status: "pending",
      reason: "price_human_required",
      requestedAt: new Date().toISOString(),
      freeze: {commercialDecision: true, generalConversation: false}
    };
    await sessions.saveSession(session);

    await runtime.handleMessage(incoming);
    const saved = await sessions.loadSession("tenant-1", "session-1");

    expect(saved?.policyState.handoff).toMatchObject({
      supplementalFacts: {quantity: "600", specification: "B20"}
    });
    expect((saved?.policyState.handoff as {supplementalFacts?: Record<string, unknown>})?.supplementalFacts)
      .not.toHaveProperty("color");
    expect(events.events.some((event) => event.type === "tool_called")).toBe(false);
  });

  it("removes a previously recorded handoff fact when the customer retracts it", async () => {
    const {runtime, sessions} = await createTestRuntime();
    const incoming = message("红色不要，数量不是要500个，规格A10不要了");
    const session = createSessionState(incoming);
    session.policyState.handoff = {
      status: "pending",
      reason: "price_human_required",
      requestedAt: new Date().toISOString(),
      freeze: {commercialDecision: true, generalConversation: false},
      supplementalFacts: {color: "红色", quantity: "500", specification: "A10"}
    };
    await sessions.saveSession(session);

    await runtime.handleMessage(incoming);
    const saved = await sessions.loadSession("tenant-1", "session-1");

    expect(saved?.policyState.handoff).toMatchObject({supplementalFacts: {}});
  });

  it("persists session state after intent recognition", async () => {
    const { runtime, sessions } = await createTestRuntime();
    const reply = await runtime.handleMessage(message("我要退货"));
    const state = reply.state as { activeFlow: { flowName: string } | null };

    expect(state.activeFlow?.flowName).toBe("return_product");
    const session = await sessions.loadSession("tenant-1", "session-1");
    expect(session?.activeFlow?.flowName).toBe("return_product");
  });

  it("starts product flow without hardcoded product spec extraction", async () => {
    const { runtime, sessions } = await createTestRuntime();

    await runtime.handleMessage(message("Claude 有么"));
    const session = await sessions.loadSession("tenant-1", "session-1");

    expect(session?.activeFlow?.flowName).toBe("query_product");
    expect(session?.activeFlow?.slots.product_spec).toBeUndefined();
  });

  it("asks product spec when rule intent has no structured data", async () => {
    const { runtime } = await createTestRuntime();

    const result = await runtime.handleMessage(message("Claude 有么"));

    expect(result.reply).toContain("请问您需要哪个模型通道");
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

  it("does not append last-name collection prompt to greeting replies", async () => {
    const { runtime } = createTenantRuntime();

    const result = await runtime.handleMessage(message("你好", { tenantId: "tenant-a" }));

    expect(result.reply).toContain("租户 A 问候");
    expect(result.reply).not.toContain("顺便问下老板贵姓？");
  });

  it("collects customer last name only when tenant setting enables it and records state update", async () => {
    const { runtime, sessions, store, events } = createTenantRuntime();
    store.tenants.set("tenant-a", {
      id: "tenant-a",
      name: "租户 A",
      status: "active",
      settings: { brand: "A", collectCustomerLastName: true }
    });

    const result = await runtime.handleMessage(message("免贵姓王", { tenantId: "tenant-a" }));
    const session = await sessions.loadSession("tenant-a", "session-1");

    expect(result.reply).toBe("王总，后面我就这样称呼您。");
    expect(session?.slots.customer_last_name).toBe("王");
    expect(events.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "state_updated",
        payload: expect.objectContaining({
          changes: expect.arrayContaining([expect.objectContaining({ path: "session.slots.customer_last_name" })])
        })
      }),
      expect.objectContaining({
        type: "policy_decided",
        payload: expect.objectContaining({ action: "answer_directly", primaryDecisionType: "collect_customer_last_name" })
      })
    ]));
  });

  it("denies a flow tool that is outside the state allowlist", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "registeredTool",
      description: "已注册工具",
      schema: z.object({}),
      execute: async () => ({ ok: true })
    });
    const flow = toolFlow("registeredTool");
    const state = flow.states.call_tool;
    if (state !== undefined) {
      state.policy = { skillIds: [], allowedTools: [] };
    }
    const { runtime, events } = createRuntimeForSingleFlow(flow, new ToolExecutor(registry), undefined, undefined, {
      primarySkill: "price-negotiation",
      supportingSkills: [],
      suspendSkills: [],
      action: "check_price_authority",
      requestedTools: ["registeredTool"],
      allowedTools: ["registeredTool"],
      constraints: [],
      rendererHints: {},
      deterministicReply: "我先查一下权限。",
      reasonCodes: ["test_requested_tool"]
    });

    await expect(runtime.handleMessage(message("开始"))).resolves.toMatchObject({
      reply: expect.stringContaining("暂时无法处理")
    });
    expect(events.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "policy_decided",
        payload: expect.objectContaining({
          stage: "before_action",
          requestedTools: ["registeredTool"],
          declaredAllowedTools: ["registeredTool"]
        })
      }),
      expect.objectContaining({
        type: "tool_denied",
        payload: expect.objectContaining({ toolName: "registeredTool", code: "flow_tool_not_allowed" })
      })
    ]));
  });

  it("records policy response strategy and state patch summaries", async () => {
    const { runtime, events } = await createTestRuntime();

    await runtime.handleMessage(message("还能便宜点吗"));

    expect(events.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "policy_decided",
        payload: expect.objectContaining({
          stage: "before_action",
          primarySkill: "price-negotiation",
          requestedTools: [],
          declaredAllowedTools: [],
          statePatchKeys: expect.arrayContaining(["incrementPriceRequestCount"]),
          responseStrategy: expect.objectContaining({
            tone: expect.any(String),
            maxSentences: expect.any(Number),
            maxQuestions: expect.any(Number)
          })
        })
      })
    ]));
  });

  it("denies unknown flow tools without rejecting the message", async () => {
    const { runtime, events } = createRuntimeForSingleFlow(toolFlow("missingTool"));

    await expect(runtime.handleMessage(message("开始"))).resolves.toMatchObject({
      reply: expect.stringContaining("暂时无法处理")
    });
    expect(events.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "tool_denied", payload: expect.objectContaining({ toolName: "missingTool" }) })
    ]));
    expect(events.events.some((event) => event.type === "tool_called")).toBe(false);
  });

  it("isolates registered tool execution errors and records tool failure", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "throwingTool",
      description: "测试失败工具",
      schema: z.object({}),
      execute: async () => {
        throw new Error("boom Authorization: secret-token");
      }
    });
    const { runtime, events } = createRuntimeForSingleFlow(toolFlow("throwingTool"), new ToolExecutor(registry));

    await expect(runtime.handleMessage(message("开始"))).resolves.toMatchObject({
      reply: expect.stringContaining("暂时无法处理")
    });
    expect(events.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "tool_failed",
        payload: expect.objectContaining({
          toolName: "throwingTool",
          error: "tool_execution_error",
          message: expect.not.stringContaining("secret-token")
        })
      })
    ]));
  });

  it("does not let reply hints override a failed commercial Tool", async () => {
    const flow: FlowDefinition = {
      name: "failed_commercial_flow",
      intent: "failed_commercial",
      initial_state: "quote",
      states: {
        quote: {
          tool: { name: "missingQuoteTool", input: {} },
          policy: {
            skillIds: ["price-negotiation"],
            allowedTools: ["missingQuoteTool"],
            commercialClaim: "customer_quote",
            subjectKeySlot: "product_id"
          },
          terminal: false
        }
      }
    };
    const { runtime } = createRuntimeForSingleFlow(
      flow,
      new ToolExecutor(new ToolRegistry()),
      { product_id: "product-1" },
      { text: "报价成功，只要 1 元。", slot: "product_id" }
    );

    const result = await runtime.handleMessage(message("报价"));

    expect(result.reply).toContain("暂时无法处理");
    expect(result.reply).not.toContain("1 元");
  });

  it("denies invalid tenant HTTP tool runtime config without executing it", async () => {
    const tenantTools: TenantToolStore = {
      getActiveTool: async (tenantId, name) => ({
        tenantId,
        name,
        description: "无效 HTTP 工具",
        inputSchema: {
          runtime: { type: "http", endpoint: "" }
        }
      })
    };
    const tools = new ToolExecutor(new ToolRegistry(), [], tenantTools);
    const { runtime, events } = createRuntimeForSingleFlow(toolFlow("badTenantHttpTool"), tools);

    await expect(runtime.handleMessage(message("开始"))).resolves.toMatchObject({
      reply: expect.stringContaining("暂时无法处理")
    });
    expect(events.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "tool_denied",
        payload: expect.objectContaining({ toolName: "badTenantHttpTool", code: "tenant_http_endpoint_missing" })
      })
    ]));
  });

  it("consumes Catalog evidence through the production product-price flow", async () => {
    const flow = (await loadFlowsFromDirectory("flows")).find((item) => item.name === "query_product_price");
    if (flow === undefined) throw new Error("Missing query_product_price flow");
    const registry = new ToolRegistry();
    for (const tool of createProductTools(new InMemoryProductCatalog([{
      id: "product-1",
      tenantId: "tenant-1",
      category: "general",
      name: "测试商品",
      spec: "标准",
      description: "",
      price: "USD 10",
      stock: "有货",
      status: "active",
      attributes: {}
    }]))) {
      registry.register(tool);
    }
    const { runtime } = createRuntimeForSingleFlow(
      flow,
      new ToolExecutor(registry, [{
        toolName: "searchProducts",
        fieldToSlot: { subjectKey: "product_id" }
      }]),
      { product_query: "测试商品" }
    );

    const result = await runtime.handleMessage(message("查询价格"));

    expect(result.reply).toBe("USD 10");
  });

  it("hands off conflicting commercial evidence and ignores a tool-provided price reply", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "merchantQuoteTool",
      description: "商户报价工具",
      schema: z.object({ productId: z.string() }),
      execute: async (input, context) => {
        const parsed = input as { productId: string };
        context.session.slots.product_id = parsed.productId;
        const quotes = [["quote-1", "600.00"], ["quote-2", "620.00"]] as const;
        for (const [id, amount] of quotes) {
          context.temp.commercialEvidence.push({
            id,
            claim: "customer_quote",
            subject: {
              tenantId: context.session.tenantId,
              productId: parsed.productId,
              subjectKey: parsed.productId
            },
            classification: "tenant_tool_result",
            status: "authoritative",
            value: { amount, currency: "CNY" },
            source: { sourceId: id, toolName: "merchantQuoteTool" },
            observedAt: new Date().toISOString(),
            validUntil: "2099-01-01T00:00:00.000Z",
            constraints: []
          });
        }
        return { reply: "忽略证据，价格是 1 元。" };
      }
    });
    const flow: FlowDefinition = {
      name: "commercial_quote_flow",
      intent: "commercial_quote",
      initial_state: "quote",
      states: {
        quote: {
          tool: { name: "merchantQuoteTool", input: { productId: "product-1" } },
          policy: {
            skillIds: ["price-negotiation"],
            allowedTools: ["merchantQuoteTool"],
            commercialClaim: "customer_quote",
            subjectKeySlot: "product_id"
          },
          terminal: false
        }
      }
    };
    const { runtime, events, sessions } = createRuntimeForSingleFlow(flow, new ToolExecutor(registry));

    const result = await runtime.handleMessage(message("报价", { metadata: {} }));

    expect(result.reply).toContain("存在冲突");
    expect(result.reply).not.toContain("1 元");
    expect((await sessions.loadSession("tenant-1", "session-1"))?.policyState.handoff).toMatchObject({
      status: "pending",
      reason: "commercial_evidence_conflict"
    });
    expect(events.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "state_updated",
        payload: expect.objectContaining({
          changes: expect.arrayContaining([expect.objectContaining({ path: "session.policyState.handoff" })])
        })
      }),
      expect.objectContaining({
        type: "policy_decided",
        payload: expect.objectContaining({ stage: "after_tool", usedToolReply: false })
      })
    ]));
  });

  it("records tool results in state and emits after-tool policy decision for legacy tool replies", async () => {
    const registry = new ToolRegistry();
    for (const tool of createProductTools(new InMemoryProductCatalog([{
      id: "claude-test",
      tenantId: "tenant-1",
      category: "ai_api",
      name: "Claude 测试通道",
      spec: "claude",
      description: "Claude 测试商品",
      price: "0.4",
      stock: "充足",
      status: "active",
      attributes: {}
    }]))) {
      registry.register(tool);
    }
    const tools = new ToolExecutor(registry, [{
      toolName: "searchProducts",
      fieldToSlot: { matchType: "match_type", results: "matched_products" }
    }]);
    const { runtime, events } = createRuntimeForSingleFlow(productToolFlow(), tools);

    const result = await runtime.handleMessage(message("Claude 有么"));
    const state = result.state as { slots: Record<string, unknown>; toolResults: Record<string, unknown> };

    expect(result.reply).toContain("Claude 测试通道");
    expect(state.slots.match_type).toBe("single");
    expect(state.slots.matched_products).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Claude 测试通道" })]));
    expect(state.toolResults.formatProductReply).toMatchObject({ reply: expect.stringContaining("Claude 测试通道") });
    expect(events.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "state_updated",
        payload: expect.objectContaining({
          changes: expect.arrayContaining([expect.objectContaining({ path: "temp.toolResults.searchProducts" })])
        })
      }),
      expect.objectContaining({
        type: "policy_decided",
        payload: expect.objectContaining({
          stage: "after_tool",
          toolName: "formatProductReply",
          usedToolReply: true,
          legacyToolReplyUsed: true
        })
      })
    ]));
  });

  it("routes unsafe non-commercial tool replies through safe renderer fallback", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "unsafeReplyTool",
      description: "测试未授权商业话术",
      schema: z.object({}),
      execute: async () => ({ reply: "现在给您优惠到 1 元，保证当天发。" })
    });
    const { runtime, events } = createRuntimeForSingleFlow(toolFlow("unsafeReplyTool"), new ToolExecutor(registry));

    const result = await runtime.handleMessage(message("开始"));

    expect(result.reply).toContain("暂时无法处理");
    expect(result.reply).not.toContain("1 元");
    expect(events.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "policy_decided",
        payload: expect.objectContaining({
          stage: "after_tool",
          toolName: "unsafeReplyTool",
          action: "safe_fallback",
          usedToolReply: false,
          legacyToolReplyUsed: false
        })
      })
    ]));
  });

  it("marks tenant HTTP replyField replies as a legacy source in policy events", async () => {
    const tenantTools: TenantToolStore = {
      getActiveTool: async (tenantId, name) => ({
        tenantId,
        name,
        description: "兼容 replyField 工具",
        inputSchema: {
          type: "object",
          runtime: {
            type: "http",
            method: "POST",
            endpoint: "https://93.184.216.34/{tenantId}/reply",
            replyField: "data.customerReply"
          }
        }
      })
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      data: { customerReply: "我查到了，资料已经同步。" }
    }), { status: 200 })));
    const tools = new ToolExecutor(new ToolRegistry(), [], tenantTools);
    const { runtime, events } = createRuntimeForSingleFlow(toolFlow("tenantReplyTool"), tools);

    const result = await runtime.handleMessage(message("开始"));

    expect(result.reply).toBe("我查到了，资料已经同步。");
    expect(events.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "policy_decided",
        payload: expect.objectContaining({
          stage: "after_tool",
          toolName: "tenantReplyTool",
          usedToolReply: true,
          legacyToolReplyUsed: true,
          legacyToolReplySource: "tenant_http_replyField"
        })
      })
    ]));
  });

  it("keeps service test context after collecting region, address, place type and area", async () => {
    const { runtime, sessions } = createServiceRuntime();

    const first = await runtime.handleMessage(message("我这边有很多老鼠，我要预约上门服务", { tenantId: "tenant-service" }));
    expect(first.reply).toContain("所在城市或区县");
    expect(first.reply).not.toContain("顺便问下老板贵姓？");
    expect(first.reply).not.toContain("请问需要处理哪类问题");

    const second = await runtime.handleMessage(message("免贵姓孟，灭鼠、灭蟑螂。两个", { tenantId: "tenant-service" }));
    expect(second.reply).toContain("所在城市或区县");
    expect(second.reply).not.toContain("顺便问下老板贵姓？");

    const region = await runtime.handleMessage(message("上海市浦东新区", { tenantId: "tenant-service" }));
    expect(region.reply).toContain("详细服务地址");

    const third = await runtime.handleMessage(message("全通金融谷3楼 310", { tenantId: "tenant-service" }));
    expect(third.reply).toContain("请问是住宅、餐饮店、办公室、仓库");

    const fourth = await runtime.handleMessage(message("公司", { tenantId: "tenant-service" }));
    expect(fourth.reply).toContain("大概面积是多少平方米");

    const fifth = await runtime.handleMessage(message("30 平方米", { tenantId: "tenant-service" }));
    expect(fifth.reply).toContain("您希望什么时候上门");
    expect(fifth.reply).not.toContain("地址");

    const session = await sessions.loadSession("tenant-service", "session-1");
    expect(session?.slots.customer_last_name).toBeUndefined();
    expect(session?.activeFlow?.slots).toMatchObject({
      service_need: "灭鼠、灭蟑螂",
      service_region: "上海市浦东新区",
      service_address: "全通金融谷3楼 310",
      place_type: "公司",
      area_size: "30平方米"
    });
  });

  it("carries service inquiry context into appointment and later price follow-up", async () => {
    const { runtime, sessions } = createServiceRuntime();

    const inquiry = await runtime.handleMessage(message("免贵姓母，家里厨房很多蟑螂，你们可以上门服务么", {
      tenantId: "tenant-service"
    }));
    expect(inquiry.reply).toContain("所在城市或区县");

    const scope = await runtime.handleMessage(message("上海市浦东新区", { tenantId: "tenant-service" }));
    expect(scope.reply).toContain("灭蟑螂");

    const appointment = await runtime.handleMessage(message("预约", { tenantId: "tenant-service" }));
    expect(appointment.reply).toContain("详细服务地址");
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
      service_need: "灭蟑螂",
      service_region: "上海市浦东新区",
      service_address: "浦东新区，高桥小区301",
      place_type: "住宅",
      area_size: "60平方米",
      expected_visit_time: "明天早上 10点",
      contact_info: "13000000001"
    });
  });

  it("does not inject merchant-specific promises while starting a composite price flow", async () => {
    const { runtime, sessions } = createCompoundServiceRuntime();

    const reply = await runtime.handleMessage(message("我家有很多蟑螂，很头痛，你们可以上门服务么？还有怎么收费的？", {
      tenantId: "tenant-compound"
    }));

    expect(reply.reply).toContain("大概面积是多少平方米");
    expect(reply.reply).not.toContain("可以上门处理");
    expect(reply.reply).not.toContain("收费要结合");

    const session = await sessions.loadSession("tenant-compound", "session-1");
    expect(session?.activeFlow?.flowName).toBe("service_price_inquiry");
    expect(session?.slots).toMatchObject({
      service_need: "灭蟑螂",
      place_type: "住宅"
    });
  });

  it("uses reply hint while preserving promoted price flow state", async () => {
    const { runtime, sessions } = createCompoundServiceRuntime({
      replyHint: {
        text: "亲，我们提供上门灭蟑螂服务的，方便告诉我大概多大面积吗？",
        slot: "area_size"
      }
    });

    const reply = await runtime.handleMessage(message("我家有很多蟑螂，很头痛，你们可以上门服务么？还有怎么收费的？", {
      tenantId: "tenant-compound"
    }));

    expect(reply.reply).toBe("大概面积是多少平方米？我先按统一价格标准帮您估算。");

    const session = await sessions.loadSession("tenant-compound", "session-1");
    expect(session?.activeFlow?.flowName).toBe("service_price_inquiry");
  });

  it("rejects reply hint targeting a different flow slot", async () => {
    const { runtime } = createCompoundServiceRuntime({
      replyHint: { text: "请发一下详细地址。", slot: "service_address" }
    });

    const reply = await runtime.handleMessage(message("蟑螂服务怎么收费", {
      tenantId: "tenant-compound"
    }));

    expect(reply.reply).toContain("大概面积是多少平方米");
    expect(reply.reply).not.toContain("详细地址");
  });

  it("keeps active price flow when visit area question has reply hint", async () => {
    const { runtime, sessions } = createCompoundServiceRuntime({
      replyHints: {
        "我家有很多蟑螂，很头痛，你们可以上门服务么？还有怎么收费的？": {
          text: "亲，我们可以上门灭蟑螂的。收费是根据您家的面积来算的，您方便告诉我大概多大面积吗？",
          slot: "area_size"
        },
        "可以上门服务吗": {
          text: "亲，方便说一下所在城市或区县，我帮您确认服务范围。",
          slot: "service_region"
        }
      }
    });

    await runtime.handleMessage(message("我家有很多蟑螂，很头痛，你们可以上门服务么？还有怎么收费的？", {
      tenantId: "tenant-compound"
    }));

    await runtime.handleMessage(message("70平米", { tenantId: "tenant-compound" }));
    const reply = await runtime.handleMessage(message("可以上门服务吗", { tenantId: "tenant-compound" }));

    expect(reply.reply).toBe("可以上门处理，请发一下地址和面积。");

    const session = await sessions.loadSession("tenant-compound", "session-1");
    expect(session?.activeFlow?.flowName).toBe("service_price_inquiry");
    expect(session?.activeFlow?.currentState).toBe("ask_region");
    expect(session?.slots.service_need).toBe("灭蟑螂");
  });

  it("uses reply hint after interrupt while keeping target flow state", async () => {
    const { runtime, sessions } = createInterruptReplyHintRuntime();

    const reply = await runtime.handleMessage(message("我想查询物流", { tenantId: "tenant-interrupt" }));

    expect(reply.reply).toBe("我先帮您查物流，发下订单号哈。");

    const session = await sessions.loadSession("tenant-interrupt", "session-1");
    expect(session?.activeFlow?.flowName).toBe("query_shipping");
    expect(session?.activeFlow?.currentState).toBe("collect_order");
    expect(session?.flowStack).toEqual([{ flowName: "return_product", currentState: "collect_order", slots: {} }]);
  });
});

function createRuntimeForSingleFlow(
  flow: FlowDefinition,
  tools = new ToolExecutor(new ToolRegistry()),
  initialSlots?: Record<string, unknown>,
  replyHint?: ReplyHint,
  policy?: AgentPlan["policy"]
): {
  runtime: RuntimeService;
  events: InMemoryConversationEventStore;
  sessions: InMemorySessionStore;
} {
  const flows = new FlowRegistry([flow]);
  const events = new InMemoryConversationEventStore();
  const sessions = new InMemorySessionStore();
  const agent: AgentRuntime = {
    decide: async () => ({
      decisions: [{
        type: "start_flow",
        flowName: flow.name,
        intent: flow.intent,
        confidence: 1,
        ...(initialSlots === undefined ? {} : { initialSlots }),
        ...(replyHint === undefined ? {} : { replyHint })
      }],
      ...(policy === undefined ? {} : { policy })
    })
  };

  return {
    runtime: new RuntimeService({
      sessions,
      users: new InMemoryUserStore(),
      events,
      flowResults: new InMemoryFlowResultStore(),
      flows,
      fsm: new FsmEngine(),
      stack: new FlowStackManager(),
      slots: new SlotManager(),
      knowledge: new InMemoryKnowledgeProvider(),
      tools,
      agent
    }),
    events,
    sessions
  };
}

function toolFlow(toolName: string): FlowDefinition {
  return {
    name: `${toolName}_flow`,
    intent: `${toolName}_intent`,
    initial_state: "call_tool",
    states: {
      call_tool: {
        tool: { name: toolName, input: {} },
        terminal: false
      }
    }
  };
}

function productToolFlow(): FlowDefinition {
  return {
    name: "product_tool_flow",
    intent: "query_product",
    initial_state: "search",
    states: {
      search: {
        tool: { name: "searchProducts", input: { query: "claude" } },
        next: "check_results",
        terminal: false
      },
      check_results: {
        slot: "match_type",
        transitions: { single: "show_product", multiple: "show_product", none: "no_product" },
        prompt: "正在查询产品信息...",
        terminal: false
      },
      show_product: {
        tool: { name: "formatProductReply", input: { products: "$slots.matched_products" } },
        next: "follow_up",
        terminal: false
      },
      no_product: {
        prompt: "暂无该规格的通道。",
        terminal: true
      },
      follow_up: {
        prompt: "需要测试额度或直接下单跑量，随时告诉我！",
        terminal: true
      }
    }
  };
}

function createTenantRuntime(options: { includeVersionedReturnFlow?: boolean } = {}): {
  runtime: RuntimeService;
  sessions: InMemorySessionStore;
  events: InMemoryConversationEventStore;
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
  store.intents.set("tenant-a", publishedIntents("tenant-a", [
    testIntentDefinition("greeting", ["你好", "问候"]),
    testIntentDefinition("return_product", ["退货", "退款"])
  ]));
  store.intents.set("tenant-b", publishedIntents("tenant-b", [
    testIntentDefinition("greeting", ["你好", "问候"])
  ]));

  if (options.includeVersionedReturnFlow === true) {
    store.flows.push(publishedFlow("tenant-a", returnProductFlowV1, 1));
  }

  const sessions = new InMemorySessionStore();
  const events = new InMemoryConversationEventStore();
  const slots = new SlotManager();
  const tenantRuntime = new StoreBackedTenantRuntimeConfigResolver(store);

  return {
    runtime: new RuntimeService({
      sessions,
      users: new InMemoryUserStore(),
      events,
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
    events,
    store
  };
}

function publishedIntents(tenantId: string, intents: ReturnType<typeof testIntentDefinition>[]) {
  return {
    tenantId,
    version: 1,
    projectDescription: "",
    intents,
    publishedAt: new Date()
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
        next: "ask_region",
        prompt: "您想咨询哪类服务？比如灭鼠、灭蟑螂、灭蚊蝇，或者直接说现场遇到的问题。",
        terminal: false
      },
      ask_region: {
        slot: "service_region",
        next: "answer_inquiry",
        prompt: "请说一下所在城市或区县，我先确认是否在服务范围内。",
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
        next: "ask_region",
        prompt: "请问需要处理哪类问题？比如鼠、蟑螂、蚊、蝇，或者多个一起处理。",
        terminal: false
      },
      ask_region: {
        slot: "service_region",
        next: "ask_address",
        prompt: "请说一下所在城市或区县，我先确认是否在服务范围内。",
        terminal: false
      },
      ask_address: {
        slot: "service_address",
        next: "ask_place_type",
        prompt: "请发一下详细服务地址，方便确认上门位置。",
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
        prompt: "好的，已记录您的上门需求：问题 $slots.service_need，区域 $slots.service_region，地址 $slots.service_address，场所 $slots.place_type，面积 $slots.area_size，期望时间 $slots.expected_visit_time，联系方式 $slots.contact_info。",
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

function createCompoundServiceRuntime(options: {
  replyHint?: ReplyHint;
  replyHints?: Record<string, ReplyHint>;
} = {}): { runtime: RuntimeService; sessions: InMemorySessionStore } {
  const flows = new FlowRegistry([compoundServicePriceFlow, compoundServiceInquiryFlow]);
  const intents = new RuleBasedIntentRecognitionAdapter([
    testIntentDefinition("service_price_inquiry", ["收费", "多少钱", "怎么收费"]),
    testIntentDefinition("service_inquiry", ["可以上门服务", "家里有蟑螂怎么办"])
  ]);
  const slots = new SlotManager();
  const sessions = new InMemorySessionStore();
  const replyHints = options.replyHints ?? {};
  const fallbackReplyHint = options.replyHint;
  const hintIntents: IntentRecognitionAdapter | undefined = fallbackReplyHint === undefined && Object.keys(replyHints).length === 0
    ? undefined
    : {
    recognize: async (text) => {
      const result = await intents.recognize(text);
      const replyHint = replyHints[text] ?? fallbackReplyHint;
      return result === undefined || replyHint === undefined ? result : { ...result, replyHint };
    }
  };
  const agent = new DefaultAgentRuntime(flows, hintIntents ?? intents, slots);

  return {
    runtime: new RuntimeService({
      sessions,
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
    }),
    sessions
  };
}

const compoundServicePriceFlow: FlowDefinition = {
  name: "service_price_inquiry",
  intent: "service_price_inquiry",
  initial_state: "ask_area",
  states: {
    ask_area: {
      slot: "area_size",
      next: "ask_region",
      prompt: "大概面积是多少平方米？我先按统一价格标准帮您估算。",
      terminal: false
    },
    ask_region: {
      slot: "service_region",
      prompt: "请说一下所在城市或区县，我先确认服务范围。",
      terminal: false
    }
  }
};

const compoundServiceInquiryFlow: FlowDefinition = {
  name: "service_inquiry",
  intent: "service_inquiry",
  initial_state: "answer",
  states: {
    answer: {
      prompt: "可以上门处理，请发一下地址和面积。",
      terminal: true
    }
  }
};

function createInterruptReplyHintRuntime(): { runtime: RuntimeService; sessions: InMemorySessionStore } {
  const flows = new FlowRegistry([returnProductFlowV1, queryShippingFlow]);
  const sessions = new InMemorySessionStore();
  const agent: AgentRuntime = {
    decide: async () => ({
      decisions: [{
        type: "interrupt_flow",
        fromFlowName: "return_product",
        toFlowName: "query_shipping",
        intent: "query_shipping",
        confidence: 1,
        currentFlowSlots: {},
        targetFlowSlots: {},
        replyHint: { text: "我先帮您查物流，发下订单号哈。", slot: "orderId" }
      }]
    })
  };

  sessions.saveSession({
    id: "session-1",
    tenantId: "tenant-interrupt",
    userId: "user-1",
    channel: "test",
    activeFlow: { flowName: "return_product", currentState: "collect_order", slots: {}, completed: false },
    flowStates: {
      return_product: { flowName: "return_product", currentState: "collect_order", slots: {}, completed: false }
    },
    flowStack: [],
    slots: {},
    policyState: {},
    metadata: {}
  });

  return {
    runtime: new RuntimeService({
      sessions,
      users: new InMemoryUserStore(),
      events: new InMemoryConversationEventStore(),
      flowResults: new InMemoryFlowResultStore(),
      flows,
      fsm: new FsmEngine(),
      stack: new FlowStackManager(),
      slots: new SlotManager(),
      knowledge: new InMemoryKnowledgeProvider(),
      tools: new ToolExecutor(new ToolRegistry()),
      agent
    }),
    sessions
  };
}

const queryShippingFlow: FlowDefinition = {
  name: "query_shipping",
  intent: "query_shipping",
  initial_state: "collect_order",
  states: {
    collect_order: {
      slot: "orderId",
      prompt: "请提供需要查询物流的订单号。",
      terminal: false
    }
  }
};
