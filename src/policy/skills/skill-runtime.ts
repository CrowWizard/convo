import type { RuntimeContext } from "../../runtime/runtime-context.js";
import type { ConversationAction } from "../../runtime/conversation-action.js";
import type { PolicyDecision } from "../policy-decision.js";
import type { SkillManifest } from "./skill-schema.js";
import { SkillRegistry } from "./skill-registry.js";
import {
  classifyTrustQuestion,
  getConversationSkillPolicies,
  readConfiguredSlot,
  selectTrustEvidence,
  type PriceNegotiationPolicy,
  type TrustBuildingPolicy
} from "./tenant-skill-policy.js";

const MAX_REPLY_SENTENCES = 2;
const MAX_REPLY_QUESTIONS = 1;

export class SkillRuntime {
  public constructor(private readonly registry: SkillRegistry) {}

  public decide(
    context: RuntimeContext,
    intent?: string,
    allowedSkillIds?: readonly string[]
  ): PolicyDecision | undefined {
    const matches = this.registry.list()
      .filter((skill) => (
        skill.mode === "realtime" &&
        (allowedSkillIds === undefined || allowedSkillIds.includes(skill.id)) &&
        this.hasRequiredContext(skill, context) &&
        this.matches(skill, context.message.message, intent)
      ))
      .sort((left, right) => right.priority - left.priority || left.id.localeCompare(right.id));

    if (matches.length === 0) return undefined;

    const primary = matches.find((skill) => skill.kind === "primary");
    const supporting = matches.filter((skill) => skill.kind === "supporting");
    const policies = getConversationSkillPolicies(context.tenant.settings);
    const actionSource = primary ?? this.supportingActionSource(supporting, context, policies.trustBuilding);

    if (actionSource === undefined) return undefined;

    const resolved = actionSource.id === "price-negotiation"
      ? this.resolvePriceNegotiation(actionSource, context, policies.priceNegotiation)
      : actionSource.id === "trust-building"
        ? this.resolveTrustBuilding(actionSource, context, policies.trustBuilding)
        : this.resolveManifestAction(actionSource, context);
    const replyParts = this.replyParts(resolved.reply, actionSource, supporting, context);
    const deterministicReply = normalizeReply(replyParts);

    const decision: PolicyDecision = {
      primarySkill: primary?.id ?? null,
      supportingSkills: supporting.map((skill) => skill.id),
      suspendSkills: this.suspendedSkillIds(matches, actionSource),
      action: resolved.action,
      allowedTools: [...actionSource.allowedTools],
      constraints: unique(matches.flatMap((skill) => skill.constraints)),
      rendererHints: this.mergeRendererHints(primary, supporting),
      deterministicReply,
      replyParts,
      reasonCodes: [
        ...matches.map((skill) => `skill_trigger:${skill.id}`),
        ...resolved.reasonCodes
      ]
    };

    if (resolved.targetIntent !== undefined) decision.targetIntent = resolved.targetIntent;
    return decision;
  }

  private resolvePriceNegotiation(
    skill: SkillManifest,
    context: RuntimeContext,
    policy: PriceNegotiationPolicy | undefined
  ): ResolvedSkillAction {
    const requestCount = numberState(context, "skills.priceNegotiation.requestCount");
    const subjectKey = readConfiguredSlot(context, policy?.subjectKeySlot);

    if (policy?.requiredSubject !== false && policy?.subjectKeySlot !== undefined && subjectKey === undefined) {
      return this.replyFor(skill, "label_then_probe", ["price_subject_missing"]);
    }

    switch (policy?.strategy) {
      case "tool_authority":
        return this.replyFor(skill, "check_price_authority", ["price_authority_tool_required"], policy.targetIntent);
      case "business_evaluation":
        return this.replyFor(skill, "request_business_evaluation", ["price_business_evaluation_required"], policy.targetIntent);
      case "human_only":
        return this.replyFor(skill, "handoff_to_human", ["price_human_required"], policy.targetIntent);
      case "fixed_price":
        return this.replyFor(skill, "hold_price", ["price_policy_fixed"]);
      case "listed_price_only":
        return requestCount >= 3
          ? this.replyFor(skill, "offer_alternative", ["price_listed_only_repeated"] , policy.alternativeIntent)
          : this.replyFor(skill, "hold_price", ["price_listed_only"]);
      case undefined:
        return this.resolveManifestAction(skill, context);
    }
  }

  private resolveTrustBuilding(
    skill: SkillManifest,
    context: RuntimeContext,
    policy: TrustBuildingPolicy | undefined
  ): ResolvedSkillAction {
    const category = classifyTrustQuestion(context.message.message);

    if (category === undefined) {
      return this.replyFor(skill, "clarify_intent", ["trust_category_ambiguous"]);
    }

    const productId = readConfiguredSlot(context, policy?.productIdSlot);
    const evidence = selectTrustEvidence(policy, productId === undefined ? { category } : { category, productId });

    if (evidence.length === 0) {
      return this.replyFor(skill, "state_evidence_unavailable", ["trust_evidence_unavailable"]);
    }

    const claims = unique(evidence.map((item) => item.claim));
    if (claims.length > 1) {
      return this.replyFor(skill, "handoff_evidence_conflict", ["trust_evidence_conflict"]);
    }

    return {
      action: "provide_verified_evidence",
      reply: claims[0] ?? this.fallbackReply(skill, "state_evidence_unavailable"),
      reasonCodes: ["trust_evidence_matched"]
    };
  }

  private resolveManifestAction(skill: SkillManifest, context: RuntimeContext): ResolvedSkillAction {
    for (const rule of skill.actionRules) {
      const value = readContextPath(context, rule.path);

      if (typeof value === "number" && value >= rule.gte) {
        return this.replyFor(skill, rule.action, [`skill_rule:${rule.path}:gte:${rule.gte}`]);
      }
    }

    return this.replyFor(skill, skill.defaultAction, ["skill_default_action"]);
  }

  private replyFor(
    skill: SkillManifest,
    action: ConversationAction,
    reasonCodes: string[],
    targetIntent?: string
  ): ResolvedSkillAction {
    const result: ResolvedSkillAction = {
      action,
      reply: this.fallbackReply(skill, action),
      reasonCodes
    };

    if (targetIntent !== undefined) result.targetIntent = targetIntent;
    return result;
  }

  private fallbackReply(skill: SkillManifest, action: ConversationAction): string {
    const reply = skill.rendererHints.fallbackReplies[action];
    if (reply === undefined) {
      throw new Error(`Conversation Skill ${skill.id} 缺少 Action ${action} 的确定性回复`);
    }
    return reply;
  }

  private replyParts(
    mainReply: string,
    actionSource: SkillManifest,
    supporting: SkillManifest[],
    context: RuntimeContext
  ): string[] {
    const empathy = supporting.find((skill) => skill.id === "empathy");
    const factualTrustReply = actionSource.id === "trust-building" && classifyTrustQuestion(context.message.message) !== undefined;
    const recentlyUsedEmpathy = recentEmpathyWasUsed(context);

    if (empathy === undefined || actionSource.id === "empathy" || factualTrustReply || recentlyUsedEmpathy) {
      return [mainReply];
    }

    return ["听得出来您对这个情况有顾虑。", mainReply];
  }

  private supportingActionSource(
    supporting: SkillManifest[],
    context: RuntimeContext,
    trustPolicy: TrustBuildingPolicy | undefined
  ): SkillManifest | undefined {
    const trust = supporting.find((skill) => skill.id === "trust-building");
    if (trust !== undefined && classifyTrustQuestion(context.message.message) !== undefined) {
      return trust;
    }

    if (trust !== undefined && trustPolicy !== undefined && supporting.length === 1) {
      return trust;
    }

    return supporting[0];
  }

  private suspendedSkillIds(matches: SkillManifest[], actionSource: SkillManifest): string[] {
    return matches
      .filter((skill) => skill.kind === "primary" && skill.id !== actionSource.id)
      .map((skill) => skill.id);
  }

  private hasRequiredContext(skill: SkillManifest, context: RuntimeContext): boolean {
    return skill.requiredContext.every((requirement) => {
      const value = readContextPath(context, requirement.path);

      if (requirement.validator === "non_empty_string") {
        return typeof value === "string" && value.trim().length > 0;
      }

      return isLegacyApprovedEvidence(value);
    });
  }

  private matches(skill: SkillManifest, message: string, intent?: string): boolean {
    const normalized = message.toLocaleLowerCase();
    const intentMatched = intent !== undefined && skill.triggers.intents.includes(intent);
    const keywordMatched = skill.triggers.keywords.some((keyword) => normalized.includes(keyword.toLocaleLowerCase()));
    return intentMatched || keywordMatched;
  }

  private mergeRendererHints(
    primary: SkillManifest | undefined,
    supporting: SkillManifest[]
  ): Record<string, unknown> {
    const hints = Object.assign({}, ...supporting.map((skill) => skill.rendererHints), primary?.rendererHints ?? {});
    return {
      ...hints,
      maxSentences: Math.min(MAX_REPLY_SENTENCES, numberHint(hints.maxSentences, MAX_REPLY_SENTENCES)),
      maxQuestions: MAX_REPLY_QUESTIONS,
      avoidAbsoluteClaims: supporting.some((skill) => skill.rendererHints.avoidAbsoluteClaims === true) ||
        primary?.rendererHints.avoidAbsoluteClaims === true
    };
  }
}

type ResolvedSkillAction = {
  action: ConversationAction;
  reply: string;
  targetIntent?: string;
  reasonCodes: string[];
};

function normalizeReply(parts: string[]): string {
  const reply = parts.map((part) => part.trim()).filter(Boolean).join("");
  const questionCount = (reply.match(/[？?]/g) ?? []).length;
  const sentenceCount = reply.split(/[。！？!?]/).filter((part) => part.trim().length > 0).length;

  if (questionCount > MAX_REPLY_QUESTIONS) {
    throw new Error("Conversation Skill 回复每轮最多允许一个问题");
  }

  if (sentenceCount > MAX_REPLY_SENTENCES) {
    throw new Error("Conversation Skill 回复每轮最多允许两句话");
  }

  return reply;
}

function recentEmpathyWasUsed(context: RuntimeContext): boolean {
  const value = readContextPath(context, "session.policyState.skills.empathy.lastUsedAt");
  if (typeof value !== "string") return false;
  const timestamp = Date.parse(value);
  return !Number.isNaN(timestamp) && Date.now() - timestamp < 10 * 60 * 1000;
}

function numberState(context: RuntimeContext, path: string): number {
  const value = readContextPath(context, `session.policyState.${path}`);
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function numberHint(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readContextPath(context: RuntimeContext, path: string): unknown {
  const segments = path.split(".");
  let current: unknown = context;

  for (const segment of segments) {
    if (typeof current !== "object" || current === null || !(segment in current)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }

  return current;
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values));
}

function isLegacyApprovedEvidence(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const evidence = value as Record<string, unknown>;
  const facts = evidence.facts;

  return evidence.status === "approved" &&
    typeof evidence.sourceId === "string" && evidence.sourceId.trim().length > 0 &&
    typeof evidence.verifiedAt === "string" && !Number.isNaN(Date.parse(evidence.verifiedAt)) &&
    Array.isArray(facts) && facts.length > 0 &&
    facts.every((fact) => typeof fact === "string" && fact.trim().length > 0);
}
