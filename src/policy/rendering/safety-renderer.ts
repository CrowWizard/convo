import type { ConversationAction } from "../../runtime/conversation-action.js";
import type { ToolReplyDecision } from "../../runtime/tool-reply-decision.js";
import type { CommercialEvidence, CommercialResolution } from "../evidence/commercial-evidence.js";
import type { PolicyDecision } from "../policy-decision.js";
import type { SafeReplyPlan } from "./safe-reply-plan.js";

export class SafetyRenderer {
  public renderCommercialResolution(resolution: CommercialResolution): ToolReplyDecision {
    const plan = this.planCommercialResolution(resolution);
    return {
      action: this.actionForResolution(resolution),
      reply: plan.fallbackReply,
      usedToolReply: false,
      legacyToolReplyUsed: false
    };
  }

  public planCommercialResolution(resolution: CommercialResolution): SafeReplyPlan {
    switch (resolution.outcome) {
      case "answer_known_fact": {
        const evidence = resolution.evidence[0];
        if (evidence === undefined) return commercialFallbackPlan();
        const fact = renderCommercialEvidence(evidence);
        return {
          facts: [fact],
          cannotClaim: ["最低价", "额外优惠", "未验证折扣", "售后保证", "发货时效"],
          allowedNextAction: evidence.claim === "discount_offer" ? "confirm_discount_offer" : "answer_directly",
          maxQuestions: 0,
          maxSentences: 2,
          tone: "professional",
          avoidPhrases: ["最低", "保证", "一定"],
          fallbackReply: fact
        };
      }
      case "handoff_to_human":
        return {
          facts: [],
          cannotClaim: ["价格结论", "折扣承诺", "售后保证", "资质证明"],
          allowedNextAction: "handoff_to_human",
          maxQuestions: 0,
          maxSentences: 2,
          tone: "firm",
          avoidPhrases: ["可以优惠", "没问题", "保证"],
          fallbackReply: "当前商业信息存在冲突，需要人工确认，我已记录为待处理。"
        };
      case "safe_fallback":
        return commercialFallbackPlan();
    }
  }

  public planPolicyReply(decision: PolicyDecision): SafeReplyPlan {
    const strategy = decision.responseStrategy;
    return {
      facts: [decision.deterministicReply],
      cannotClaim: ["未授权价格", "未授权折扣", "发货时效", "售后保证", "资质证明"],
      allowedNextAction: decision.action,
      maxQuestions: strategy?.maxQuestions ?? 1,
      maxSentences: strategy?.maxSentences ?? 2,
      tone: strategy?.tone ?? "professional",
      avoidPhrases: strategy?.avoidPhrases ?? [],
      fallbackReply: decision.deterministicReply
    };
  }

  public planToolReply(reply: string, fallbackReply: string): SafeReplyPlan {
    if (isUnsafeToolReply(reply) || containsUnauthorizedCommercialFact(reply)) {
      return {
        facts: [],
        cannotClaim: ["价格", "优惠", "折扣", "最低价", "售后保证", "资质证明"],
        allowedNextAction: "safe_fallback",
        maxQuestions: 0,
        maxSentences: 2,
        tone: "firm",
        avoidPhrases: ["优惠", "折扣", "最低", "保证"],
        fallbackReply
      };
    }

    return {
      facts: [reply],
      cannotClaim: ["未授权价格", "未授权折扣", "发货时效", "售后保证", "资质证明"],
      allowedNextAction: "answer_directly",
      maxQuestions: 1,
      maxSentences: 3,
      tone: "professional",
      avoidPhrases: [],
      fallbackReply: reply
    };
  }

  private actionForResolution(resolution: CommercialResolution): ConversationAction {
    if (resolution.outcome === "answer_known_fact") {
      return resolution.evidence[0]?.claim === "discount_offer" ? "confirm_discount_offer" : "answer_directly";
    }
    if (resolution.outcome === "handoff_to_human") return "handoff_to_human";
    return "safe_fallback";
  }
}

function isUnsafeToolReply(reply: string): boolean {
  return /(?:^|\n)\s*(?:Error|TypeError|ReferenceError|SyntaxError):/i.test(reply) ||
    /\b(?:Authorization|Bearer|Traceback|ECONN|ETIMEDOUT|stack|http_tool_)\b/i.test(reply) ||
    /\bat\s+[A-Za-z0-9_$]+\s*\(/.test(reply);
}

function containsUnauthorizedCommercialFact(reply: string): boolean {
  return /\d+(?:\.\d+)?\s*(?:元|块|rmb|￥|¥)/i.test(reply) ||
    /(?:优惠|折扣|打折|最低|底价)/.test(reply) ||
    /(?:当天发|次日达|\d+\s*(?:小时|天)内发)/.test(reply) ||
    /(?:保证|包退|包换|正品|资质)/.test(reply);
}

function renderCommercialEvidence(evidence: CommercialEvidence): string {
  const value = evidence.value;
  if (value?.text !== undefined) return value.text;
  if (value?.amount !== undefined && value.currency !== undefined) {
    return `当前确认结果为 ${value.amount} ${value.currency}。`;
  }
  return "当前商业信息已确认，但缺少可安全展示的值。";
}

function commercialFallbackPlan(): SafeReplyPlan {
  return {
    facts: [],
    cannotClaim: ["价格", "优惠", "折扣", "最低价", "售后保证", "资质证明"],
    allowedNextAction: "safe_fallback",
    maxQuestions: 0,
    maxSentences: 2,
    tone: "firm",
    avoidPhrases: ["优惠", "折扣", "最低", "保证"],
    fallbackReply: "当前没有可验证的商业信息，我不能直接给出价格或优惠结论。"
  };
}
