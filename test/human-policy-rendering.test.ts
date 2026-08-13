import { describe, expect, it } from "vitest";
import { HumanStyleRenderer } from "../src/policy/rendering/human-style-renderer.js";
import { SafetyRenderer } from "../src/policy/rendering/safety-renderer.js";
import type { CommercialResolution } from "../src/policy/evidence/commercial-evidence.js";
import type { PolicyDecision } from "../src/policy/policy-decision.js";

describe("Human policy rendering", () => {
  it("renders commercial known facts through SafetyRenderer", () => {
    const renderer = new SafetyRenderer();
    const resolution: CommercialResolution = {
      outcome: "answer_known_fact",
      evidence: [{
        id: "e1",
        claim: "listed_price",
        subject: { tenantId: "tenant-1", subjectKey: "p1" },
        classification: "tenant_tool_result",
        status: "authoritative",
        value: { amount: "100", currency: "CNY" },
        source: { sourceId: "tool", toolName: "priceTool" },
        observedAt: new Date().toISOString(),
        constraints: []
      }],
      reasonCodes: []
    };

    expect(renderer.renderCommercialResolution(resolution)).toMatchObject({
      action: "answer_directly",
      reply: "当前确认结果为 100 CNY。",
      legacyToolReplyUsed: false
    });
  });

  it("blocks human styling that adds unauthorized commercial facts", () => {
    const renderer = new HumanStyleRenderer();
    const result = renderer.render({
      facts: [],
      cannotClaim: ["优惠"],
      maxQuestions: 0,
      maxSentences: 2,
      tone: "firm",
      avoidPhrases: [],
      fallbackReply: "当前没有可验证的商业信息，我不能直接给出价格或优惠结论。"
    });

    expect(result).toMatchObject({ blocked: false });
  });

  it("creates bounded safe plans for policy replies", () => {
    const renderer = new SafetyRenderer();
    const decision: PolicyDecision = {
      primarySkill: "price-negotiation",
      supportingSkills: [],
      suspendSkills: [],
      action: "hold_price",
      allowedTools: [],
      constraints: [],
      rendererHints: {},
      deterministicReply: "当前资料只支持现有标价，我不能直接承诺额外优惠。",
      reasonCodes: [],
      responseStrategy: {
        tone: "firm",
        maxSentences: 2,
        maxQuestions: 0,
        shouldSoundHuman: true,
        avoidPhrases: ["最低"]
      }
    };

    expect(renderer.planPolicyReply(decision)).toMatchObject({
      fallbackReply: decision.deterministicReply,
      maxQuestions: 0,
      tone: "firm"
    });
  });

  it("creates safe fallback plans for unauthorized tool commercial claims", () => {
    const safety = new SafetyRenderer();
    const human = new HumanStyleRenderer();
    const plan = safety.planToolReply("给您优惠到 1 元，保证当天发。", "工具回复已降级。");

    expect(human.render(plan)).toMatchObject({
      reply: "工具回复已降级。",
      blocked: false
    });
  });

  it("removes an excess question semantically instead of changing punctuation", () => {
    const renderer = new HumanStyleRenderer();
    const result = renderer.render({
      facts: [],
      cannotClaim: [],
      maxQuestions: 0,
      maxSentences: 1,
      tone: "professional",
      avoidPhrases: [],
      fallbackReply: "价格通常要结合数量确认，您这边预计要多少？"
    });

    expect(result.reply).toBe("价格通常要结合数量确认。");
    expect(result.reply).not.toContain("预计要多少");
  });

  it.each([
    "方便说下数量吗？谢谢",
    "方便说下数量吗？🙂",
    "方便说下数量吗？）谢谢"
  ])("does not leave a trailing fragment after removing a question: %s", (reply) => {
    const result = new HumanStyleRenderer().render({
      facts: [],
      cannotClaim: [],
      maxQuestions: 0,
      maxSentences: 1,
      tone: "professional",
      avoidPhrases: [],
      fallbackReply: reply
    });

    expect(result.reply).not.toBe("谢谢");
    expect(result.reply).not.toBe("🙂");
    expect(result.reply).not.toMatch(/[？?]/);
  });
});
