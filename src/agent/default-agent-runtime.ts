import { FlowRegistry } from "../flow/flow-registry.js";
import type { FlowDefinition } from "../flow/flow-types.js";
import type { RuntimeContext } from "../runtime/runtime-context.js";
import type { ReplyHint } from "../intent/intent-recognition-adapter.js";
import type { IntentRecognitionAdapter, IntentRecognitionCandidate } from "../intent/intent-recognition-adapter.js";
import { SlotManager } from "../slot/slot-manager.js";
import type { PolicyDecision } from "../policy/policy-decision.js";
import { buildSlotState, decideSlotPolicy, recordSlotAsked, recordSlotIgnored } from "../policy/slots/slot-policy.js";
import { defaultConversationRhythmState, type ConversationRhythmState } from "../policy/rhythm/conversation-rhythm.js";
import { userSignalSchema } from "../policy/signals/user-signal.js";
import type { SkillRuntime } from "../policy/skills/skill-runtime.js";
import {
  StaticTenantRuntimeConfigResolver,
  type TenantAgentRuntimeConfig,
  type TenantRuntimeConfigResolver
} from "../runtime/tenant-runtime-config.js";
import { createSalesOpeningReply, type CustomerChatProvider } from "./customer-chat-provider.js";
import type { AgentDecision, AgentPlan, AgentRuntime } from "./agent-runtime.js";
import { SafetyRenderer } from "../policy/rendering/safety-renderer.js";
import { HumanStyleRenderer } from "../policy/rendering/human-style-renderer.js";
import { isSafeReplyHint } from "../slot/service-slot-policy.js";
import {applyReplyBounds} from "../policy/rendering/reply-bounds.js";

export class DefaultAgentRuntime implements AgentRuntime {
  private readonly configResolver: TenantRuntimeConfigResolver;
  private readonly slots: SlotManager;
  private readonly customerChat: CustomerChatProvider | undefined;
  private readonly skills: SkillRuntime | undefined;
  private readonly safetyRenderer = new SafetyRenderer();
  private readonly humanStyleRenderer = new HumanStyleRenderer();

  public constructor(
    configResolver: TenantRuntimeConfigResolver,
    slots: SlotManager,
    customerChat?: CustomerChatProvider,
    skills?: SkillRuntime
  );
  public constructor(
    flows: FlowRegistry,
    intents: IntentRecognitionAdapter,
    slots: SlotManager,
    customerChat?: CustomerChatProvider,
    salesAgentName?: string,
    skills?: SkillRuntime
  );
  public constructor(
    first: TenantRuntimeConfigResolver | FlowRegistry,
    second: SlotManager | IntentRecognitionAdapter,
    third?: SlotManager | CustomerChatProvider,
    fourth?: CustomerChatProvider | SkillRuntime,
    fifth?: string,
    sixth?: SkillRuntime
  ) {
    if (first instanceof FlowRegistry) {
      this.configResolver = new StaticTenantRuntimeConfigResolver(first, second as IntentRecognitionAdapter, fifth);
      this.slots = third as SlotManager;
      this.customerChat = fourth as CustomerChatProvider | undefined;
      this.skills = sixth;
      return;
    }

    this.configResolver = first;
    this.slots = second as SlotManager;
    this.customerChat = third as CustomerChatProvider | undefined;
    this.skills = fourth as SkillRuntime | undefined;
  }

  public async decide(context: RuntimeContext): Promise<AgentPlan> {
    const config = await this.configResolver.resolveAgentConfig(context);

    if (context.session.activeFlow !== undefined) {
      return this.decideActiveFlow(context, config);
    }

    return this.decideWithoutActiveFlow(context, config);
  }

  private async decideWithoutActiveFlow(context: RuntimeContext, config: TenantAgentRuntimeConfig): Promise<AgentPlan> {
    const intent = await config.intents.recognize(context.message.message, context);
    const policy = this.skills?.decide(context, intent?.intent);
    const policyPlan = this.startPolicyFlow(policy, config);

    if (this.isHighPriorityPolicy(policy)) {
      if (this.shouldLetIntentFlowHandlePolicy(policy, intent, config)) {
        // 让已发布 Flow 优先处理明确业务意图，避免闲聊 Skill 抢占正式流程。
      } else {
      if (policyPlan !== undefined) return policyPlan;
      return this.plan({
        type: "reply",
        reply: await this.createSalesFallbackReply(context, config, policy)
      }, policy);
      }
    }

    if (intent !== undefined) {
      const flow = config.flows.getByIntent(intent.intent);

      if (flow !== undefined) {
        const decision: Extract<AgentDecision, { type: "start_flow" }> = {
          type: "start_flow",
          flowName: flow.name,
          intent: intent.intent,
          confidence: intent.confidence
        };
        const secondaryIntents = this.secondaryIntents(intent.candidates, intent.intent, config.flows);

        if (secondaryIntents !== undefined) {
          decision.secondaryIntents = secondaryIntents;
        }

        if (intent.data !== undefined && Object.keys(intent.data).length > 0) {
          decision.initialSlots = intent.data;
        }

        if (intent.replyHint !== undefined) {
          decision.replyHint = intent.replyHint;
        }

        return this.plan(decision);
      }
    }

    if (policyPlan !== undefined) return policyPlan;

    return this.plan({
      type: "reply",
      reply: await this.createSalesFallbackReply(context, config, policy)
    }, policy);
  }

  private async decideActiveFlow(context: RuntimeContext, config: TenantAgentRuntimeConfig): Promise<AgentPlan> {
    const activeFlow = context.session.activeFlow;

    if (activeFlow === undefined) {
      return this.decide(context);
    }

    const flow = await this.configResolver.getFlowDefinition(
      context.session.tenantId,
      activeFlow.flowName,
      activeFlow.flowVersion
    );

    if (flow === undefined) {
      return this.recoverFromInvalidActiveFlow(context, `missing_flow:${activeFlow.flowName}`);
    }

    const state = flow.states[activeFlow.currentState];

    if (state === undefined) {
      return this.recoverFromInvalidActiveFlow(context, `missing_state:${activeFlow.currentState}`);
    }

    const extracted = await this.extractValidSlots(
      context.message.message,
      this.getMissingSlots(flow, activeFlow.slots),
      state.slot
    );
    const intent = await config.intents.recognize(context.message.message, context);

    const policy = this.skills?.decide(context, intent?.intent, state.policy?.skillIds);
    if (this.isHighPriorityPolicy(policy)) {
      if (policy?.primarySkill === "polite-slot-filling") {
        // 槽位礼貌策略只通过 SlotPolicy 调整追问，不作为独立回复抢占 active Flow。
      } else {
      const policyPlan = await this.interruptOrReplyForPolicy(policy, activeFlow.flowName, context, config);
      if (policyPlan !== undefined) return policyPlan;
      }
    }

    const llmSlots = intent?.data ?? {};
    const mergedSlots = { ...activeFlow.slots, ...extracted, ...llmSlots };
    const newSlotsFromThisRound = { ...extracted, ...llmSlots };

    if (intent !== undefined && intent.intent !== flow.intent && !this.shouldKeepActiveFlow(newSlotsFromThisRound)) {
      const nextFlow = config.flows.getByIntent(intent.intent);

      if (nextFlow !== undefined) {
        const targetMissingSlots = this.getMissingSlots(nextFlow, {});
        const targetFlowSlots = await this.extractValidSlots(context.message.message, targetMissingSlots);

        const decision: Extract<AgentDecision, { type: "interrupt_flow" }> = {
          type: "interrupt_flow",
          fromFlowName: flow.name,
          toFlowName: nextFlow.name,
          intent: intent.intent,
          confidence: intent.confidence,
          currentFlowSlots: newSlotsFromThisRound,
          targetFlowSlots: { ...targetFlowSlots, ...(intent.data ?? {}) }
        };

        if (intent.replyHint !== undefined) {
          decision.replyHint = intent.replyHint;
        }

        return this.plan(decision);
      }
    }

    if (Object.keys(newSlotsFromThisRound).length > 0) {
      const decisions: AgentDecision[] = [{ type: "update_slots", flowName: flow.name, slots: newSlotsFromThisRound }];

      if (state.slot !== undefined && (mergedSlots[state.slot] === undefined || mergedSlots[state.slot] === null)) {
        decisions.push(this.slotDecision(context, flow.name, state.slot, state, intent?.replyHint));
      } else {
        decisions.push({ type: "continue_flow", flowName: flow.name });
      }

      return { decisions };
    }

    if (state.slot === undefined || (mergedSlots[state.slot] !== undefined && mergedSlots[state.slot] !== null)) {
      return this.plan({ type: "continue_flow", flowName: flow.name });
    }

    return this.plan(this.slotDecision(context, flow.name, state.slot, state, intent?.replyHint));
  }

  private slotDecision(
    context: RuntimeContext,
    flowName: string,
    slotName: string,
    state: FlowDefinition["states"][string],
    replyHint: ReplyHint | undefined
  ): AgentDecision {
    if ((context.temp.userSignal?.signals ?? []).some((signal) => signal === "slot_avoidance" || signal === "disengagement")) {
      recordSlotIgnored(context.session.policyState, slotName);
    }

    const slotState = buildSlotState(slotName, state, context.session.policyState, context.session.activeFlow?.slots[slotName]);
    const decision = decideSlotPolicy(slotState, readRhythm(context.session.policyState.rhythm));

    if (decision.decision === "skip_slot" && state.next !== undefined) {
      return {type: "skip_slot", flowName, slotName, nextState: state.next};
    }
    if (decision.decision === "pause_slot_collection" && decision.reply !== undefined) {
      return {type: "reply", reply: decision.reply};
    }
    if (decision.decision === "offer_alternative" && decision.reply !== undefined) {
      return {type: "reply", reply: decision.reply};
    }

    recordSlotAsked(context.session.policyState, slotName);
    if (decision.decision === "explain_and_ask" && state.slotPolicy?.reasonRequired !== undefined) {
      return {type: "reply", reply: `${state.slotPolicy.reasonRequired}${this.matchingHint(context, replyHint, slotName) ?? state.prompt ?? `请提供 ${slotName}。`}`};
    }

    return {type: "reply", reply: this.matchingHint(context, replyHint, slotName) ?? state.prompt ?? `请提供 ${slotName}。`};
  }

  private matchingHint(context: RuntimeContext, replyHint: ReplyHint | undefined, slotName: string): string | undefined {
    return context.temp.toolAttempted !== true && isSafeReplyHint(replyHint, slotName) ? replyHint?.text : undefined;
  }

  private startPolicyFlow(
    policy: PolicyDecision | undefined,
    config: TenantAgentRuntimeConfig
  ): AgentPlan | undefined {
    if (policy?.targetIntent === undefined) return undefined;
    const targetFlow = config.flows.getByIntent(policy.targetIntent);
    if (targetFlow === undefined) return undefined;

    return this.plan({
      type: "start_flow",
      flowName: targetFlow.name,
      intent: policy.targetIntent,
      confidence: 1
    }, policy);
  }

  private async interruptOrReplyForPolicy(
    policy: PolicyDecision | undefined,
    activeFlowName: string,
    context: RuntimeContext,
    config: TenantAgentRuntimeConfig
  ): Promise<AgentPlan | undefined> {
    if (policy === undefined) return undefined;

    if (policy.targetIntent !== undefined) {
      const targetFlow = config.flows.getByIntent(policy.targetIntent);
      if (targetFlow !== undefined && targetFlow.name !== activeFlowName) {
        return this.plan({
          type: "interrupt_flow",
          fromFlowName: activeFlowName,
          toFlowName: targetFlow.name,
          intent: policy.targetIntent,
          confidence: 1,
          currentFlowSlots: {},
          targetFlowSlots: {}
        }, policy);
      }
    }

    const decisions: AgentDecision[] = [{
      type: "reply",
      reply: await this.createSalesFallbackReply(context, config, policy)
    }];
    if (this.shouldResumeAfterPolicyReply(policy, context)) decisions.push({ type: "resume_flow" });
    return policy === undefined ? { decisions } : { decisions, policy };
  }

  private isHighPriorityPolicy(policy: PolicyDecision | undefined): boolean {
    return policy?.primarySkill !== null && policy?.primarySkill !== undefined ||
      policy?.action === "provide_verified_evidence" ||
      policy?.action === "state_evidence_unavailable" ||
      policy?.action === "handoff_evidence_conflict";
  }

  private shouldLetIntentFlowHandlePolicy(
    policy: PolicyDecision | undefined,
    intent: { intent: string } | undefined,
    config: TenantAgentRuntimeConfig
  ): boolean {
    return policy?.primarySkill === "smalltalk-redirect" && intent !== undefined && config.flows.getByIntent(intent.intent) !== undefined;
  }

  private shouldResumeAfterPolicyReply(policy: PolicyDecision | undefined, context: RuntimeContext): boolean {
    return policy?.primarySkill === "trust-building" && context.session.flowStack.length > 0;
  }

  private async createSalesFallbackReply(
    context: RuntimeContext,
    config: TenantAgentRuntimeConfig,
    policy?: PolicyDecision
  ): Promise<string> {
    if (policy?.primarySkill === "smalltalk-redirect") {
      return this.smalltalkReply(context, policy);
    }
    const policyReply = this.policyFallbackReply(policy);
    if (policyReply !== undefined) return policyReply;

    const reply = await this.customerChat?.reply(context.message.message, context, {
      name: config.defaultAgentName,
      personaPrompt: config.defaultAgentPersonaPrompt,
      businessContext: config.businessContext,
      policy
    });

    return this.applyRhythmStrategy(
      this.applyResponseStrategy(reply ?? createSalesOpeningReply(config.defaultAgentName), policy),
      context
    );
  }

  private smalltalkReply(context: RuntimeContext, policy: PolicyDecision): string {
    if (policy.action === "smalltalk_then_resume") return "您好，我在的，请问有什么可以帮您？";
    return "我在的。";
  }

  private policyFallbackReply(policy: PolicyDecision | undefined): string | undefined {
    if (policy === undefined) return undefined;
    const plan = this.safetyRenderer.planPolicyReply(policy);
    return this.humanStyleRenderer.render(plan).reply;
  }

  private applyResponseStrategy(reply: string, policy: PolicyDecision | undefined): string {
    const strategy = policy?.responseStrategy;
    if (strategy === undefined) return reply;

    return applyReplyBounds(reply, strategy.maxSentences, strategy.maxQuestions);
  }

  private applyRhythmStrategy(reply: string, context: RuntimeContext): string {
    const rhythm = readRhythm(context.session.policyState.rhythm);
    const shortReply = rhythm.userShortReplyStreak >= 2 || rhythm.botExplanationStreak >= 2;
    const noQuestion = rhythm.botQuestionStreak >= 2 || rhythm.userAvoidanceStreak >= 1 || rhythm.frictionScore >= 2;
    return applyReplyBounds(reply, shortReply ? 1 : 3, noQuestion ? 0 : 1);
  }

  private getMissingSlots(flow: FlowDefinition, slots: Record<string, unknown>): string[] {
    const missingSlots: string[] = [];

    for (const state of Object.values(flow.states)) {
      if ((state.slot !== undefined && (slots[state.slot] === undefined || slots[state.slot] === null)) && !missingSlots.includes(state.slot)) {
        missingSlots.push(state.slot);
      }
    }

    return missingSlots;
  }

  private getFlowSlots(flow: FlowDefinition): string[] {
    return Object.values(flow.states)
      .map((state) => state.slot)
      .filter((slot): slot is string => slot !== undefined);
  }

  private shouldKeepActiveFlow(newSlots: Record<string, unknown>): boolean {
    return Object.keys(newSlots).length > 0;
  }

  private secondaryIntents(
    candidates: IntentRecognitionCandidate[] | undefined,
    primaryIntent: string,
    flows: FlowRegistry
  ): string[] | undefined {
    const result = (candidates ?? [])
      .filter((candidate) => candidate.intent !== primaryIntent && flows.getByIntent(candidate.intent) !== undefined)
      .map((candidate) => candidate.intent);

    return result.length === 0 ? undefined : result;
  }

  private async extractValidSlots(
    text: string,
    requiredSlots: string[],
    currentSlot?: string | undefined
  ): Promise<Record<string, unknown>> {
    if (requiredSlots.length === 0) {
      return {};
    }

    const extracted = await this.slots.extractSlots(text, requiredSlots, currentSlot);
    const validation = this.slots.validateSlots(extracted);

    if (!validation.valid) {
      return {};
    }

    return extracted;
  }

  private async recoverFromInvalidActiveFlow(context: RuntimeContext, reason: string): Promise<AgentPlan> {
    const config = await this.configResolver.resolveAgentConfig(context);
    const fallbackPlan = await this.decideWithoutActiveFlow(context, config);
    const decisions: AgentDecision[] = [
      { type: "clear_active_flow", reason },
      ...fallbackPlan.decisions
    ];

    return fallbackPlan.policy === undefined ? { decisions } : { decisions, policy: fallbackPlan.policy };
  }

  private plan(decision: AgentDecision, policy?: PolicyDecision): AgentPlan {
    return policy === undefined ? { decisions: [decision] } : { decisions: [decision], policy };
  }
}

function readRhythm(value: unknown): ConversationRhythmState {
  const defaults = defaultConversationRhythmState();
  if (typeof value !== "object" || value === null || Array.isArray(value)) return defaults;
  const current = value as Record<string, unknown>;
  const result: ConversationRhythmState = {
    botQuestionStreak: typeof current.botQuestionStreak === "number" ? current.botQuestionStreak : defaults.botQuestionStreak,
    botExplanationStreak: typeof current.botExplanationStreak === "number" ? current.botExplanationStreak : defaults.botExplanationStreak,
    userShortReplyStreak: typeof current.userShortReplyStreak === "number" ? current.userShortReplyStreak : defaults.userShortReplyStreak,
    userAvoidanceStreak: typeof current.userAvoidanceStreak === "number" ? current.userAvoidanceStreak : defaults.userAvoidanceStreak,
    frictionScore: typeof current.frictionScore === "number" ? current.frictionScore : defaults.frictionScore
  };
  if (typeof current.lastBotAction === "string") result.lastBotAction = current.lastBotAction;
  const parsedSignal = userSignalSchema.safeParse(current.lastUserSignal);
  if (parsedSignal.success) result.lastUserSignal = parsedSignal.data;
  return result;
}
