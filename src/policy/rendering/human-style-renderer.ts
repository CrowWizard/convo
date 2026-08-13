import type { RenderedSafeReply, SafeReplyPlan } from "./safe-reply-plan.js";
import {applyReplyBounds} from "./reply-bounds.js";

export class HumanStyleRenderer {
  public render(plan: SafeReplyPlan): RenderedSafeReply {
    const reply = applyReplyBounds(this.style(plan), plan.maxSentences, plan.maxQuestions);
    const violation = this.findViolation(plan, reply);

    if (violation !== undefined) {
      return {
        reply: applyReplyBounds(plan.fallbackReply, plan.maxSentences, plan.maxQuestions),
        blocked: true,
        reason: violation
      };
    }

    return { reply, blocked: false };
  }

  private style(plan: SafeReplyPlan): string {
    if (plan.tone === "warm" && plan.facts.length > 0 && plan.maxSentences > 1) {
      return `我帮您确认到：${plan.facts[0]}`;
    }

    return plan.fallbackReply;
  }

  private findViolation(plan: SafeReplyPlan, reply: string): string | undefined {
    const normalizedReply = reply.toLocaleLowerCase();
    const source = `${plan.facts.join("\n")}\n${plan.fallbackReply}`.toLocaleLowerCase();
    const riskyPatterns = [
      /\d+(?:\.\d+)?\s*(?:元|块|rmb|￥|¥)/i,
      /(?:优惠|折扣|打折|最低|底价)/,
      /(?:当天发|次日达|\d+\s*(?:小时|天)内发)/,
      /(?:保证|包退|包换|正品|资质)/
    ];

    for (const pattern of riskyPatterns) {
      const replyMatches = normalizedReply.match(pattern) ?? [];
      const sourceMatches = source.match(pattern) ?? [];
      if (replyMatches.length > sourceMatches.length) return "新增未授权商业事实";
    }

    for (const phrase of plan.cannotClaim) {
      if (phrase.length > 0 && reply.includes(phrase) && !plan.fallbackReply.includes(phrase) && !plan.facts.some((fact) => fact.includes(phrase))) {
        return `命中禁止声明：${phrase}`;
      }
    }

    const questionCount = (reply.match(/[？?]/g) ?? []).length;
    if (questionCount > plan.maxQuestions) return "问题数量超限";

    const sentenceCount = reply.split(/[。！？!?]/).filter((part) => part.trim().length > 0).length;
    if (sentenceCount > plan.maxSentences) return "句子数量超限";

    return undefined;
  }
}
