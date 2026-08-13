import { describe, expect, it } from "vitest";
import { DefaultAgentRuntime } from "../src/agent/default-agent-runtime.js";
import { FlowRegistry } from "../src/flow/flow-registry.js";
import type { FlowDefinition } from "../src/flow/flow-types.js";
import { RuleBasedIntentRecognitionAdapter } from "../src/intent/rule-based-adapter.js";
import { loadSkillsFromDirectory } from "../src/policy/skills/skill-loader.js";
import { SkillRegistry } from "../src/policy/skills/skill-registry.js";
import { SkillRuntime } from "../src/policy/skills/skill-runtime.js";
import { createRuntimeContext, createSessionState, type RuntimeContext } from "../src/runtime/runtime-context.js";
import { StateTracker } from "../src/runtime/state-tracker.js";
import { detectUserSignal } from "../src/policy/signals/user-signal-detector.js";
import { SlotManager } from "../src/slot/slot-manager.js";
import { createTestRuntime, message } from "./helpers.js";
import type { PolicyDecision } from "../src/policy/policy-decision.js";

const skillsPromise = loadSkillsFromDirectory("conversation-skills");

describe("Conversation Skills", () => {
  it("loads strict project manifests", async () => {
    const registry = new SkillRegistry(await skillsPromise);

    expect(registry.list().map((skill) => skill.id)).toEqual(expect.arrayContaining([
      "conversation-rhythm",
      "empathy",
      "emotion-recovery",
      "intent-switching",
      "polite-slot-filling",
      "price-negotiation",
      "smalltalk-redirect",
      "trust-building"
    ]));
    expect(registry.getById("price-negotiation")?.allowedTools).toEqual([]);
  });

  it("rejects duplicate skill ids", async () => {
    const [skill] = await skillsPromise;
    expect(() => new SkillRegistry(skill === undefined ? [] : [skill, skill])).toThrow("Duplicate Conversation Skill");
  });

  it.each([
    ["fixed_price", "hold_price", undefined],
    ["listed_price_only", "hold_price", undefined],
    ["tool_authority", "check_price_authority", "price_authority"],
    ["business_evaluation", "request_business_evaluation", "price_evaluation"],
    ["human_only", "handoff_to_human", "price_handoff"]
  ] as const)("resolves merchant price strategy %s", async (strategy, action, targetIntent) => {
    const context = priceContext(strategy, targetIntent);
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));

    expect(decision).toMatchObject({
      primarySkill: "price-negotiation",
      action,
      requestedTools: [],
      allowedTools: []
    });
    if (targetIntent === undefined) {
      expect(decision?.targetIntent).toBeUndefined();
    } else {
      expect(decision?.targetIntent).toBe(targetIntent);
    }
    expect(decision?.deterministicReply).not.toMatch(/\d+(?:\.\d+)?\s*元/);
  });

  it("does not ask for a product already identified by the configured subject slot", async () => {
    const context = priceContext("tool_authority", "price_authority", "product-1");
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));

    expect(decision).toMatchObject({ action: "check_price_authority", targetIntent: "price_authority" });
    expect(decision?.deterministicReply).not.toContain("哪款");
  });

  it("starts the tenant flow selected by price policy without calling a tool directly", async () => {
    const runtime = await skillRuntime();
    const flow: FlowDefinition = {
      name: "tenant_price_authority",
      intent: "price_authority",
      initial_state: "collect_quantity",
      states: {
        collect_quantity: { slot: "quantity", prompt: "请提供数量。", terminal: false }
      }
    };
    const agent = new DefaultAgentRuntime(
      new FlowRegistry([flow]),
      new RuleBasedIntentRecognitionAdapter([]),
      new SlotManager(),
      undefined,
      "客服 010",
      runtime
    );
    const context = priceContext("tool_authority", "price_authority", "product-1");

    await expect(agent.decide(context)).resolves.toMatchObject({
      decisions: [{ type: "start_flow", flowName: "tenant_price_authority", intent: "price_authority" }],
      policy: { action: "check_price_authority", targetIntent: "price_authority" }
    });
  });

  it("falls back safely when configured target intent has no published flow", async () => {
    const agent = new DefaultAgentRuntime(
      new FlowRegistry(),
      new RuleBasedIntentRecognitionAdapter([]),
      new SlotManager(),
      undefined,
      "客服 010",
      await skillRuntime()
    );
    const context = priceContext("business_evaluation", "missing_evaluation", "product-1");

    const plan = await agent.decide(context);

    expect(plan).toMatchObject({
      decisions: [{ type: "reply", reply: expect.stringContaining("进一步评估") }],
      policy: { action: "request_business_evaluation" }
    });
    expect(plan.decisions[0]).toMatchObject({
      type: "reply",
      reply: expect.stringContaining("我帮您确认到：")
    });
  });

  it("resets repeated bargaining when the configured subject changes", async () => {
    const context = priceContext("listed_price_only", undefined, "new-product");
    context.session.policyState.skills = {
      priceNegotiation: {
        requestCount: 2,
        subjectKey: "old-product",
        lastRequestAt: new Date().toISOString()
      }
    };
    const tracker = new StateTracker({
      slots: new SlotManager(),
      flows: new FlowRegistry(),
      tenantRuntime: undefined
    });

    await tracker.update(context, { collectCustomerLastName: false });

    expect(readPriceState(context.session.policyState)).toMatchObject({
      requestCount: 1,
      subjectKey: "new-product"
    });
  });

  it("applies price request increment through statePatch without double counting", async () => {
    const context = priceContext("listed_price_only", undefined, "product-1");
    const tracker = new StateTracker({ slots: new SlotManager(), flows: new FlowRegistry(), tenantRuntime: undefined });
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));
    if (decision === undefined) throw new Error("Expected decision");

    tracker.applyPolicyDecision(context, decision);
    expect(readPriceState(context.session.policyState).requestCount).toBe(1);

    const nextContext = priceContext("listed_price_only", undefined, "product-1");
    await tracker.update(nextContext, { collectCustomerLastName: false });
    const nextDecision = await skillRuntime().then((runtime) => runtime.decide(nextContext));
    if (nextDecision === undefined) throw new Error("Expected decision");

    tracker.applyPolicyDecision(nextContext, nextDecision);
    expect(readPriceState(nextContext.session.policyState).requestCount).toBe(1);
  });

  it("applies ignored slot statePatch centrally", () => {
    const context = priceContext("listed_price_only", undefined, "product-1");
    const decision: PolicyDecision = {
      primarySkill: "polite-slot-filling",
      supportingSkills: [],
      suspendSkills: [],
      action: "stop_asking_slot",
      allowedTools: [],
      constraints: [],
      rendererHints: {},
      deterministicReply: "先不追问这个信息。",
      reasonCodes: ["test"],
      statePatch: { markSlotIgnored: "order_id" }
    };

    new StateTracker({ slots: new SlotManager(), flows: new FlowRegistry(), tenantRuntime: undefined })
      .applyPolicyDecision(context, decision);

    expect(context.session.policyState.ignoredSlots).toMatchObject({ order_id: 1 });
  });

  it("persists negotiation entities from user signals", async () => {
    const context = priceContext("listed_price_only", undefined, "product-1");
    context.message.message = "别人家 80 元，你们最低多少";
    context.temp.userSignal = detectUserSignal(context.message.message);
    const tracker = new StateTracker({
      slots: new SlotManager(),
      flows: new FlowRegistry(),
      tenantRuntime: undefined
    });

    await tracker.update(context, { collectCustomerLastName: false });

    expect(readPriceState(context.session.policyState)).toMatchObject({
      requestCount: 1,
      negotiation: {
        competitorPrice: "80",
        stage: "budget_probe"
      }
    });
  });

  it("asks competitor context without following competitor price", async () => {
    const context = priceContext("listed_price_only", undefined, "product-1");
    context.message.message = "别人家 80 元，你们跟不跟";
    context.temp.userSignal = detectUserSignal(context.message.message);
    const tracker = new StateTracker({ slots: new SlotManager(), flows: new FlowRegistry(), tenantRuntime: undefined });

    await tracker.update(context, { collectCustomerLastName: false });
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));

    expect(decision).toMatchObject({ action: "ask_competitor_context" });
    expect(decision?.deterministicReply).not.toContain("80");
    expect(decision?.reasonCodes).toContain("price_competitor_context_required");
  });

  it("checks price authority only when purchase intent is clear", async () => {
    const context = priceContext("tool_authority", "price_authority", "product-1");
    context.message.message = "再便宜点我就下单";
    context.temp.userSignal = detectUserSignal(context.message.message);
    await new StateTracker({ slots: new SlotManager(), flows: new FlowRegistry(), tenantRuntime: undefined })
      .update(context, { collectCustomerLastName: false });

    await expect(skillRuntime().then((runtime) => runtime.decide(context))).resolves.toMatchObject({
      action: "check_price_authority",
      targetIntent: "price_authority"
    });
  });

  it("holds firm after repeated bargaining", async () => {
    const context = priceContext("listed_price_only", undefined, "product-1");
    context.session.policyState.skills = {
      priceNegotiation: { requestCount: 3, negotiation: { stage: "firm_hold" } }
    };
    context.temp.userSignal = detectUserSignal(context.message.message);

    await expect(skillRuntime().then((runtime) => runtime.decide(context))).resolves.toMatchObject({
      action: "offer_alternative",
      reasonCodes: expect.arrayContaining(["price_repeated_firm_hold"])
    });
  });

  it("tightens response strategy when conversation rhythm shows fatigue", async () => {
    const context = priceContext("listed_price_only", undefined, "product-1");
    context.temp.userSignal = detectUserSignal(context.message.message);
    context.session.policyState.rhythm = {
      botQuestionStreak: 2,
      botExplanationStreak: 2,
      userShortReplyStreak: 2,
      userAvoidanceStreak: 0,
      frictionScore: 0
    };

    await expect(skillRuntime().then((runtime) => runtime.decide(context))).resolves.toMatchObject({
      responseStrategy: {maxQuestions: 0, maxSentences: 1}
    });
  });

  it("keeps an exited price skill out until an explicit re-entry signal", async () => {
    const context = priceContext("listed_price_only", undefined, "product-1");
    context.session.policyState.skills = {
      priceNegotiation: {lifecycle: {status: "exited", turnCount: 1, exitedAt: new Date().toISOString()}}
    };
    context.message.message = "这个还是太贵了";
    context.temp.userSignal = detectUserSignal(context.message.message);

    const held = await skillRuntime().then((runtime) => runtime.decide(context));
    expect(held?.primarySkill).not.toBe("price-negotiation");
    const heldWithIntent = await skillRuntime().then((runtime) => runtime.decide(context, "negotiate_price"));
    expect(heldWithIntent?.primarySkill).not.toBe("price-negotiation");

    context.message.message = "再便宜点我现在就下单";
    context.temp.userSignal = detectUserSignal(context.message.message);
    await expect(skillRuntime().then((runtime) => runtime.decide(context))).resolves.toMatchObject({
      primarySkill: "price-negotiation"
    });
  });

  it("exits price lifecycle when user disengages", async () => {
    const context = priceContext("fixed_price", undefined, "product-1");
    context.message.message = "算了，不买了";
    context.temp.userSignal = detectUserSignal(context.message.message);
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));
    if (decision === undefined) throw new Error("Expected decision");
    const tracker = new StateTracker({ slots: new SlotManager(), flows: new FlowRegistry(), tenantRuntime: undefined });

    tracker.applyPolicyDecision(context, decision);

    expect(context.session.policyState.skills).toMatchObject({
      priceNegotiation: { lifecycle: { status: "exited", exitedAt: expect.any(String) } }
    });
  });

  it("applies statePatch for active slot pause", async () => {
    const context = priceContext("fixed_price", undefined, "product-1");
    context.session.activeFlow = {
      flowName: "return_product",
      currentState: "collect_order",
      slots: {},
      completed: false
    };
    context.message.message = "算了，不买了";
    context.temp.userSignal = detectUserSignal(context.message.message, true);
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));
    if (decision === undefined) throw new Error("Expected decision");

    new StateTracker({ slots: new SlotManager(), flows: new FlowRegistry(), tenantRuntime: undefined })
      .applyPolicyDecision(context, decision);

    expect(context.session.policyState.pausedSlots).toMatchObject({
      "return_product:collect_order": { pausedAt: expect.any(String), reason: "hold_price" }
    });
  });

  it("suspends price lifecycle when trust question interrupts", async () => {
    const context = trustContext("这个太贵了，售后靠谱吗", []);
    context.session.policyState.skills = { priceNegotiation: { lifecycle: { status: "active", turnCount: 1 } } };
    context.temp.userSignal = detectUserSignal(context.message.message);
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));
    if (decision === undefined) throw new Error("Expected decision");
    const tracker = new StateTracker({ slots: new SlotManager(), flows: new FlowRegistry(), tenantRuntime: undefined });

    tracker.applyPolicyDecision(context, decision);

    expect(decision.primarySkill).toBe("trust-building");
    expect(decision.suspendSkills).toContain("price-negotiation");
    expect(context.session.policyState.skills).toMatchObject({
      priceNegotiation: { lifecycle: { status: "suspended", suspendedAt: expect.any(String) } }
    });
  });

  it.each([
    ["这个是正品吗", "authenticity", "商品来源已通过审核"],
    ["售后怎么处理", "after_sales", "支持七天退换"],
    ["你们有相关资质吗", "qualification", "已取得服务资质"],
    ["结果有保证吗", "guarantee", "按已发布保证条款执行"]
  ] as const)("selects applicable %s trust evidence", async (text, category, claim) => {
    const context = trustContext(text, [{
      id: `evidence-${category}`,
      category,
      claim,
      productIds: [],
      sourceId: "tenant-policy",
      status: "approved",
      verifiedAt: "2026-07-10T00:00:00.000Z",
      validUntil: "2099-01-01T00:00:00.000Z"
    }]);
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));

    expect(decision).toMatchObject({ action: "provide_verified_evidence", deterministicReply: claim });
  });

  it("exits trust lifecycle after a factual answer and allows a later new trust question", async () => {
    const context = trustContext("这个是正品吗", [{
      id: "authenticity-evidence",
      category: "authenticity",
      claim: "商品来源已通过审核",
      productIds: [],
      sourceId: "tenant-policy",
      status: "approved",
      verifiedAt: new Date().toISOString()
    }]);
    context.temp.userSignal = detectUserSignal(context.message.message);
    const runtime = await skillRuntime();
    const decision = runtime.decide(context);
    if (decision === undefined) throw new Error("Expected trust decision");
    new StateTracker({slots: new SlotManager(), flows: new FlowRegistry(), tenantRuntime: undefined})
      .applyPolicyDecision(context, decision);

    expect(context.session.policyState.skills).toMatchObject({
      trustBuilding: {lifecycle: {status: "exited", exitedAt: expect.any(String)}}
    });
    context.message.message = "售后靠谱吗";
    context.temp.userSignal = detectUserSignal(context.message.message);
    expect(runtime.decide(context)?.primarySkill).toBe("trust-building");
  });

  it("resumes a suspended trust skill for every supported trust expression", async () => {
    const context = trustContext("凭什么相信你们", [{
      id: "trust-evidence",
      category: "qualification",
      claim: "已取得服务资质",
      productIds: [],
      sourceId: "tenant-policy",
      status: "approved",
      verifiedAt: new Date().toISOString()
    }]);
    context.session.policyState.skills = {
      trustBuilding: {lifecycle: {status: "suspended", turnCount: 1, suspendedAt: new Date().toISOString()}}
    };
    context.temp.userSignal = detectUserSignal(context.message.message);

    expect(context.temp.userSignal.signals).toContain("trust_question");
    expect((await skillRuntime()).decide(context)?.primarySkill).toBe("trust-building");
  });

  it.each(["suspended", "exited"] as const)("resumes %s trust lifecycle from an Intent Adapter match", async (status) => {
    const context = trustContext("是不是原厂货", [{
      id: "authenticity-evidence",
      category: "authenticity",
      claim: "商品来源已通过审核",
      productIds: [],
      sourceId: "tenant-policy",
      status: "approved",
      verifiedAt: new Date().toISOString()
    }]);
    context.session.policyState.skills = {
      trustBuilding: {lifecycle: {status, turnCount: 1}}
    };
    context.temp.userSignal = detectUserSignal(context.message.message);

    expect(context.temp.userSignal.signals).not.toContain("trust_question");
    expect((await skillRuntime()).decide(context, "ask_authenticity")?.primarySkill).toBe("trust-building");
  });

  it.each([
    ["expired", "2020-01-01T00:00:00.000Z", ["product-1"]],
    ["mismatched", "2099-01-01T00:00:00.000Z", ["other-product"]]
  ] as const)("rejects %s trust evidence", async (_name, validUntil, productIds) => {
    const context = trustContext("这个是正品吗", [{
      id: "evidence-1",
      category: "authenticity",
      claim: "商品来源已通过审核",
      productIds: [...productIds],
      sourceId: "tenant-policy",
      status: "approved",
      verifiedAt: "2026-07-10T00:00:00.000Z",
      validUntil
    }], "product-1");
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));

    expect(decision).toMatchObject({ action: "state_evidence_unavailable" });
  });

  it("hands off conflicting trust evidence", async () => {
    const context = trustContext("售后怎么处理", [
      evidence("e1", "after_sales", "支持退换"),
      evidence("e2", "after_sales", "不支持退换")
    ]);
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));

    expect(decision).toMatchObject({ action: "handoff_evidence_conflict" });
  });

  it("does not let empathy change a factual trust action or add another question", async () => {
    const context = trustContext("你们售后太麻烦了，靠谱吗", []);
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));

    expect(decision).toMatchObject({
      primarySkill: "trust-building",
      supportingSkills: expect.arrayContaining(["empathy"]),
      action: "state_evidence_unavailable"
    });
    expect((decision?.deterministicReply.match(/[？?]/g) ?? []).length).toBeLessThanOrEqual(1);
  });

  it("suppresses repeated empathy within the suppression window", async () => {
    const context = priceContext("fixed_price");
    context.session.policyState.skills = {
      empathy: { lastUsedAt: new Date().toISOString() },
      priceNegotiation: { requestCount: 1 }
    };
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));

    expect(decision?.replyParts).toHaveLength(1);
    expect(decision?.deterministicReply).not.toContain("听得出来");
  });

  it("records empathy lifecycle when empathy is used", async () => {
    const context = priceContext("fixed_price");
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));
    if (decision === undefined) throw new Error("Expected decision");
    const tracker = new StateTracker({
      slots: new SlotManager(),
      flows: new FlowRegistry(),
      tenantRuntime: undefined
    });

    tracker.applyPolicyDecision(context, decision);

    expect(context.session.policyState.skills).toMatchObject({
      empathy: {
        lifecycle: {
          status: "active",
          turnCount: 1,
          lastUsedAt: expect.any(String)
        }
      }
    });
  });

  it("persists a pending handoff instead of claiming assignment completion", async () => {
    const context = priceContext("human_only", "price_handoff", "product-1");
    const decision = await skillRuntime().then((runtime) => runtime.decide(context));
    if (decision === undefined) throw new Error("Expected handoff decision");
    const tracker = new StateTracker({
      slots: new SlotManager(),
      flows: new FlowRegistry(),
      tenantRuntime: undefined
    });

    tracker.applyPolicyDecision(context, decision);

    expect(context.session.policyState.handoff).toMatchObject({
      status: "pending",
      reason: "price_human_required",
      requestedAt: expect.any(String),
      freeze: { commercialDecision: true, generalConversation: false }
    });
    expect(decision.deterministicReply).toContain("已记录为待处理");
    expect(decision.deterministicReply).not.toContain("已经转交");
  });

  it("keeps policy state server-side and ignores client metadata", async () => {
    const { runtime, sessions } = await createTestRuntime();

    await runtime.handleMessage(message("还能便宜点吗", {
      metadata: { negotiationPriceRequestCount: 99 }
    }));

    const session = await sessions.loadSession("tenant-1", "session-1");
    expect(readPriceState(session?.policyState).requestCount).toBe(1);
    expect(session?.metadata.negotiationPriceRequestCount).toBeUndefined();
  });
});

async function skillRuntime(): Promise<SkillRuntime> {
  return new SkillRuntime(new SkillRegistry(await skillsPromise));
}

function priceContext(
  strategy: "listed_price_only" | "tool_authority" | "business_evaluation" | "fixed_price" | "human_only",
  targetIntent?: string,
  subjectKey?: string
): RuntimeContext {
  const incoming = message("这个还能便宜点吗");
  const session = createSessionState(incoming);
  if (subjectKey !== undefined) session.slots.product_spec = subjectKey;
  const priceNegotiation: Record<string, unknown> = {
    strategy,
    subjectKeySlot: "product_spec",
    requiredSubject: subjectKey !== undefined,
    resetAfterMinutes: 30
  };
  if (targetIntent !== undefined) priceNegotiation.targetIntent = targetIntent;

  return createRuntimeContext(
    incoming,
    session,
    { id: "user-1", tenantId: "tenant-1", profile: {} },
    {
      id: "tenant-1",
      settings: { conversationSkillPolicies: { priceNegotiation } }
    }
  );
}

function trustContext(
  text: string,
  trustEvidence: Array<Record<string, unknown>>,
  productId?: string
): RuntimeContext {
  const incoming = message(text);
  const session = createSessionState(incoming);
  if (productId !== undefined) session.slots.product_id = productId;

  return createRuntimeContext(
    incoming,
    session,
    { id: "user-1", tenantId: "tenant-1", profile: {} },
    {
      id: "tenant-1",
      settings: {
        conversationSkillPolicies: {
          trustBuilding: {
            productIdSlot: "product_id",
            evidence: trustEvidence
          }
        }
      }
    }
  );
}

function evidence(id: string, category: string, claim: string): Record<string, unknown> {
  return {
    id,
    category,
    claim,
    productIds: [],
    sourceId: "tenant-policy",
    status: "approved",
    verifiedAt: "2026-07-10T00:00:00.000Z",
    validUntil: "2099-01-01T00:00:00.000Z"
  };
}

function readPriceState(policyState: Record<string, unknown> | undefined): Record<string, unknown> {
  const skills = toRecord(policyState?.skills);
  return toRecord(skills.priceNegotiation);
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
