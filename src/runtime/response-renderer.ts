import type { CommercialResolution } from "../policy/evidence/commercial-evidence.js";
import { HumanStyleRenderer } from "../policy/rendering/human-style-renderer.js";
import { SafetyRenderer } from "../policy/rendering/safety-renderer.js";
import type { RuntimeContext } from "./runtime-context.js";
import type { ToolReplyDecision } from "./tool-reply-decision.js";
import { slotReferenceSpecs } from "../reference/slot-reference-spec.js";

const DEFAULT_SAFE_TOOL_FALLBACK_REPLY = "这个操作暂时无法处理，我先记录下来，稍后让同事帮您确认。";

export type DialoguePolicy = {
  agentName: string;
  identityReplyTemplate: string;
  askCustomerLastNamePrompt: string;
  customerTitleSuffix: string;
  collectCustomerLastName: boolean;
};

export type ResponseRendererDependencies = {
  safetyRenderer?: SafetyRenderer;
  humanStyleRenderer?: HumanStyleRenderer;
  safeToolFallbackReply?: string;
};

export class ResponseRenderer {
  private readonly safetyRenderer: SafetyRenderer;
  private readonly humanStyleRenderer: HumanStyleRenderer;
  private readonly safeToolFallbackReply: string;

  public constructor(dependencies: ResponseRendererDependencies = {}) {
    this.safetyRenderer = dependencies.safetyRenderer ?? new SafetyRenderer();
    this.humanStyleRenderer = dependencies.humanStyleRenderer ?? new HumanStyleRenderer();
    this.safeToolFallbackReply = dependencies.safeToolFallbackReply ?? DEFAULT_SAFE_TOOL_FALLBACK_REPLY;
  }

  public renderReply(reply: string, context: RuntimeContext): string {
    return reply.replace(/\$slots\.([A-Za-z0-9_]+)/g, (_match, slotName: string) => {
      const value = context.session.activeFlow?.slots[slotName] ?? context.session.slots[slotName];

      if (value === undefined || value === null) return "";
      if (slotReferenceSpecs[slotName]?.sensitivity === "high") return "已记录的信息";
      if (typeof value === "string") return value;
      return JSON.stringify(value);
    });
  }

  public renderTemplate(template: string, values: Record<string, string>): string {
    return template.replace(/{{\s*([A-Za-z0-9_]+)\s*}}/g, (_match, key: string) => values[key] ?? "");
  }

  public applyCustomerLastNamePrompt(
    reply: string,
    context: RuntimeContext,
    policy: DialoguePolicy,
    collectedLastName: string | undefined
  ): string {
    if (!policy.collectCustomerLastName) return reply;
    if (context.session.slots.customer_last_name !== undefined) return reply;
    if (collectedLastName !== undefined) return reply;
    if (policy.askCustomerLastNamePrompt.length === 0) return reply;
    if ((reply.match(/[？?]/g) ?? []).length >= 1) return reply;
    if (context.session.metadata.customerLastNamePromptAsked === true) return reply;
    context.session.metadata.customerLastNamePromptAsked = true;
    return `${reply}\n\n${policy.askCustomerLastNamePrompt}`;
  }

  public renderCommercialResolution(resolution: CommercialResolution): ToolReplyDecision {
    return this.safetyRenderer.renderCommercialResolution(resolution);
  }

  public checkToolResultForReply(result: unknown): ToolReplyDecision {
    const reply = this.extractToolReply(result);

    if (reply === undefined) {
      return { action: "continue_flow", usedToolReply: false, legacyToolReplyUsed: false };
    }

    const plan = this.safetyRenderer.planToolReply(reply, this.safeToolFallbackReply);
    const rendered = this.humanStyleRenderer.render(plan);
    const source = this.legacyToolReplySource(result);

    if (rendered.blocked || rendered.reply !== reply) {
      return {
        action: "safe_fallback",
        reply: rendered.reply,
        usedToolReply: false,
        legacyToolReplyUsed: false
      };
    }

    return {
      action: "answer_directly",
      reply: rendered.reply,
      usedToolReply: true,
      legacyToolReplyUsed: true,
      legacyToolReplySource: source
    };
  }

  private renderProductDirectoryReply(result: unknown): string | undefined {
    if (!isRecord(result) || !Array.isArray(result.results)) return undefined;
    const products = result.results.filter(isRecord);
    if (products.length === 0) return "目前暂时没有可介绍的商品。";
    const lines = products.map((product, index) => {
      const name = readText(product.name) ?? "未命名商品";
      const spec = readText(product.spec);
      const description = readText(product.description);
      const detail = description ?? spec;
      return `${index + 1}. ${name}${detail ? `\n   ${detail}` : ""}`;
    });
    const more = result.hasMore === true ? "\n\n还有其他商品，我也可以继续为您介绍。" : "";
    return `目前有以下商品：\n\n${lines.join("\n\n")}\n\n您对哪一款比较感兴趣？${more}`;
  }

  private extractToolReply(result: unknown): string | undefined {
    if (typeof result !== "object" || result === null) return undefined;
    const reply = (result as Record<string, unknown>).reply;
    return typeof reply === "string" && reply.trim().length > 0 ? reply.trim() : undefined;
  }

  private legacyToolReplySource(result: unknown): ToolReplyDecision["legacyToolReplySource"] {
    if (typeof result !== "object" || result === null || Array.isArray(result)) return undefined;
    const source = (result as Record<string, unknown>).legacyToolReplySource;
    return source === "tenant_http_replyField" ? source : undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
