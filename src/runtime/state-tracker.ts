import { FlowRegistry } from "../flow/flow-registry.js";
import type { FlowDefinition } from "../flow/flow-types.js";
import {
  getConversationSkillPolicies,
  readConfiguredSlot
} from "../policy/skills/tenant-skill-policy.js";
import type { PolicyDecision } from "../policy/policy-decision.js";
import {
  defaultConversationRhythmState,
  updateRhythmForBotReply,
  updateRhythmForUserMessage,
  type ConversationRhythmState
} from "../policy/rhythm/conversation-rhythm.js";
import { userSignalSchema } from "../policy/signals/user-signal.js";
import {
  nextExitedLifecycleState,
  nextSuspendedLifecycleState,
  nextUsedLifecycleState,
  readLifecycleState
} from "../policy/skills/skill-lifecycle.js";
import { SlotManager } from "../slot/slot-manager.js";
import type { TenantRuntimeConfigResolver } from "./tenant-runtime-config.js";
import type { RuntimeContext } from "./runtime-context.js";

const SERVICE_CONTEXT_SLOTS = [
  "service_need",
  "service_region",
  "service_address",
  "place_type",
  "area_size",
  "expected_visit_time",
  "contact_info"
];

export type StateTrackerPolicy = {
  collectCustomerLastName: boolean;
};

export type StateChange = {
  path: string;
  source: "message" | "tool";
  flowName?: string | null;
  slotName?: string | undefined;
  toolName?: string | undefined;
};

export type StateSlotUpdate = {
  flowName: string | null;
  slots: Record<string, unknown>;
};

export type StateUpdateResult = {
  changes: StateChange[];
  slotUpdates: StateSlotUpdate[];
  collectedLastName?: string | undefined;
  customerLastNameCollected: boolean;
  onlyCustomerLastName: boolean;
};

export type StateToolResultUpdate = {
  changes: StateChange[];
  slotUpdates: StateSlotUpdate[];
};

export type StateTrackerDependencies = {
  slots: SlotManager;
  flows: FlowRegistry;
  tenantRuntime: TenantRuntimeConfigResolver | undefined;
};

export class StateTracker {
  public constructor(private readonly dependencies: StateTrackerDependencies) {}

  public async update(context: RuntimeContext, policy: StateTrackerPolicy): Promise<StateUpdateResult> {
    const changes: StateChange[] = [];
    const slotUpdates: StateSlotUpdate[] = [];
    const collectedLastName = this.extractCustomerLastName(context.message.message);
    let customerLastNameCollected = false;

    changes.push(...this.updateRhythmState(context));

    if (this.isPriceNegotiationRequest(context)) {
      changes.push(...this.updatePriceNegotiationState(context));
    }

    if (
      policy.collectCustomerLastName &&
      collectedLastName !== undefined &&
      context.session.slots.customer_last_name === undefined
    ) {
      context.session.slots.customer_last_name = collectedLastName;
      customerLastNameCollected = true;
      const slots = { customer_last_name: collectedLastName };
      slotUpdates.push({ flowName: null, slots });
      changes.push({
        path: "session.slots.customer_last_name",
        source: "message",
        flowName: null,
        slotName: "customer_last_name"
      });
    }

    const messageSlotUpdate = await this.extractMessageContextSlots(context);
    changes.push(...messageSlotUpdate.changes);
    slotUpdates.push(...messageSlotUpdate.slotUpdates);

    return {
      changes,
      slotUpdates,
      collectedLastName,
      customerLastNameCollected,
      onlyCustomerLastName: collectedLastName !== undefined && this.isOnlyCustomerLastName(context.message.message, collectedLastName)
    };
  }

  public applyPolicyDecision(context: RuntimeContext, decision: PolicyDecision): StateToolResultUpdate {
    const now = new Date().toISOString();
    const changes: StateChange[] = [];

    if (decision.primarySkill === "price-negotiation") {
      const state = skillState(context, "priceNegotiation");
      state.lastAction = decision.action;
      state.lastOutcome = decision.reasonCodes.at(-1) ?? "unknown";
      state.lastUsedAt = now;
      state.lifecycle = this.nextLifecycleForPrimary(context, "priceNegotiation", now);
      changes.push({ path: "session.policyState.skills.priceNegotiation", source: "message" });
    }

    if (decision.primarySkill === "trust-building") {
      const state = skillState(context, "trustBuilding");
      state.lastAction = decision.action;
      state.lastUsedAt = now;
      const previous = readLifecycleState(context, "trustBuilding");
      state.lifecycle = decision.action === "provide_verified_evidence" || decision.action === "state_evidence_unavailable"
        ? nextExitedLifecycleState(previous, now)
        : nextUsedLifecycleState(previous, now);
      changes.push({ path: "session.policyState.skills.trustBuilding.lifecycle", source: "message" });
    }

    for (const skillId of decision.suspendSkills) {
      const stateName = skillStateName(skillId);
      const state = skillState(context, stateName);
      state.lifecycle = nextSuspendedLifecycleState(readLifecycleState(context, stateName), now);
      changes.push({ path: `session.policyState.skills.${stateName}.lifecycle`, source: "message" });
    }

    if (decision.supportingSkills.includes("empathy") && decision.replyParts !== undefined && decision.replyParts.length > 1) {
      const state = skillState(context, "empathy");
      state.lastUsedAt = now;
      state.lifecycle = nextUsedLifecycleState(readLifecycleState(context, "empathy"), now);
      changes.push({ path: "session.policyState.skills.empathy.lastUsedAt", source: "message" });
      changes.push({ path: "session.policyState.skills.empathy.lifecycle", source: "message" });
    }

    if (decision.action === "handoff_evidence_conflict" || decision.action === "handoff_to_human") {
      const handoff = this.markPendingHandoff(context, decision.reasonCodes.at(-1) ?? decision.action, "message");
      changes.push(...handoff.changes);
    }

    changes.push(...this.applyStatePatch(context, decision));

    return { changes, slotUpdates: [] };
  }

  public recordHandoffSupplementalFacts(context: RuntimeContext): StateToolResultUpdate {
    const handoff = context.session.policyState.handoff;
    if (!isRecord(handoff) || handoff.status !== "pending") return {changes: [], slotUpdates: []};
    const mutations = handoffSupplementalFactMutations(context.message.message);
    if (Object.keys(mutations).length === 0) return {changes: [], slotUpdates: []};
    const previous = isRecord(handoff.supplementalFacts) ? handoff.supplementalFacts : {};
    let changed = false;
    for (const [key, value] of Object.entries(mutations)) {
      if (value === undefined) {
        if (key in previous) {
          delete previous[key];
          changed = true;
        }
      } else if (previous[key] !== value) {
        previous[key] = value;
        changed = true;
      }
    }
    if (!changed) return {changes: [], slotUpdates: []};
    handoff.supplementalFacts = previous;
    handoff.supplementalFactsUpdatedAt = new Date().toISOString();
    return {
      changes: [{path: "session.policyState.handoff.supplementalFacts", source: "message"}],
      slotUpdates: []
    };
  }

  private applyStatePatch(context: RuntimeContext, decision: PolicyDecision): StateChange[] {
    const patch = decision.statePatch;
    if (patch === undefined) return [];
    const changes: StateChange[] = [];

    if (patch.pauseActiveSlot === true && context.session.activeFlow !== undefined) {
      const activeFlow = context.session.activeFlow;
      const slotName = this.currentSlotName(context);
      const paused = isRecord(context.session.policyState.pausedSlots) ? context.session.policyState.pausedSlots : {};
      context.session.policyState.pausedSlots = paused;
      const key = `${activeFlow.flowName}:${activeFlow.currentState}`;
      paused[key] = { slotName, pausedAt: new Date().toISOString(), reason: decision.action };
      changes.push({ path: `session.policyState.pausedSlots.${key}`, source: "message", flowName: activeFlow.flowName, slotName });
    }

    if (patch.incrementPriceRequestCount === true && context.temp.policyStateUpdateFlags?.priceRequestCountIncremented !== true) {
      changes.push(...this.updatePriceNegotiationState(context));
    }

    if (patch.markSlotIgnored !== undefined) {
      const ignored = isRecord(context.session.policyState.ignoredSlots) ? context.session.policyState.ignoredSlots : {};
      context.session.policyState.ignoredSlots = ignored;
      const previous = ignored[patch.markSlotIgnored];
      ignored[patch.markSlotIgnored] = typeof previous === "number"
        ? previous + 1
        : 1;
      changes.push({ path: `session.policyState.ignoredSlots.${patch.markSlotIgnored}`, source: "message", slotName: patch.markSlotIgnored });
    }

    if (patch.setHandoffPending === true && !this.hasPendingHandoff(context)) {
      changes.push(...this.markPendingHandoff(context, decision.reasonCodes.at(-1) ?? decision.action, "message").changes);
    }

    return changes;
  }

  private currentSlotName(context: RuntimeContext): string | undefined {
    const activeFlow = context.session.activeFlow;
    if (activeFlow === undefined) return undefined;
    const slotState = isRecord(context.session.policyState.slots) ? context.session.policyState.slots : {};
    const current = slotState[activeFlow.currentState];
    if (isRecord(current) && typeof current.name === "string") return current.name;
    return undefined;
  }

  private hasPendingHandoff(context: RuntimeContext): boolean {
    const handoff = context.session.policyState.handoff;
    return isRecord(handoff) && handoff.status === "pending";
  }

  public markPendingHandoff(
    context: RuntimeContext,
    reason: string,
    source: StateChange["source"]
  ): StateToolResultUpdate {
    context.session.policyState.handoff = {
      status: "pending",
      reason,
      requestedAt: new Date().toISOString(),
      freeze: {
        commercialDecision: true,
        generalConversation: false
      }
    };
    return {
      changes: [{ path: "session.policyState.handoff", source }],
      slotUpdates: []
    };
  }

  public applyToolResults(
    context: RuntimeContext,
    toolName: string,
    toolResult: unknown,
    outputMapping?: Record<string, string> | undefined
  ): StateToolResultUpdate {
    const changes: StateChange[] = [{ path: `temp.toolResults.${toolName}`, source: "tool", toolName }];
    const slotUpdates: StateSlotUpdate[] = [];
    context.temp.toolResults[toolName] = toolResult;

    if (!isToolFailureResult(toolResult)) {
      const mapped = this.applyOutputMapping(context, toolName, toolResult, outputMapping);
      changes.push(...mapped.changes);
      slotUpdates.push(...mapped.slotUpdates);
    }

    return { changes, slotUpdates };
  }

  private applyOutputMapping(
    context: RuntimeContext,
    toolName: string,
    toolResult: unknown,
    outputMapping?: Record<string, string> | undefined
  ): StateToolResultUpdate {
    if (outputMapping === undefined || typeof toolResult !== "object" || toolResult === null || Array.isArray(toolResult)) {
      return { changes: [], slotUpdates: [] };
    }

    const resultRecord = toolResult as Record<string, unknown>;
    const activeFlow = context.session.activeFlow;
    const sessionSlots: Record<string, unknown> = {};
    const activeFlowSlots: Record<string, unknown> = {};
    const changes: StateChange[] = [];

    for (const [resultField, slotName] of Object.entries(outputMapping)) {
      const value = resultRecord[resultField];
      if (value === undefined || value === null) continue;

      context.session.slots[slotName] = value;
      sessionSlots[slotName] = value;
      changes.push({ path: `session.slots.${slotName}`, source: "tool", toolName, slotName });

      if (activeFlow !== undefined) {
        activeFlow.slots[slotName] = value;
        activeFlowSlots[slotName] = value;
        changes.push({ path: `session.activeFlow.slots.${slotName}`, source: "tool", flowName: activeFlow.flowName, toolName, slotName });
      }
    }

    const slotUpdates: StateSlotUpdate[] = [];
    if (Object.keys(sessionSlots).length > 0) slotUpdates.push({ flowName: null, slots: sessionSlots });
    if (activeFlow !== undefined && Object.keys(activeFlowSlots).length > 0) {
      slotUpdates.push({ flowName: activeFlow.flowName, slots: activeFlowSlots });
    }

    return { changes, slotUpdates };
  }

  public recordBotReply(context: RuntimeContext, reply: string, action: string): StateToolResultUpdate {
    const current = readRhythmState(context.session.policyState.rhythm);
    context.session.policyState.rhythm = updateRhythmForBotReply(current, reply, action);

    return {
      changes: [{ path: "session.policyState.rhythm", source: "message" }],
      slotUpdates: []
    };
  }

  private async extractMessageContextSlots(context: RuntimeContext): Promise<StateToolResultUpdate> {
    const currentSlot = await this.getCurrentActiveSlot(context);
    const extracted = await this.extractValidSlots(context.message.message, SERVICE_CONTEXT_SLOTS, currentSlot);

    if (currentSlot !== "service_region" && context.session.slots.service_region != null) {
      delete extracted.service_region;
    }

    if (Object.keys(extracted).length === 0) {
      return { changes: [], slotUpdates: [] };
    }

    const activeFlow = context.session.activeFlow;

    if (activeFlow !== undefined) {
      this.dependencies.slots.mergeSlots(activeFlow.slots, extracted);
      this.dependencies.slots.mergeSlots(context.session.slots, extracted);

      return this.slotUpdate(activeFlow.flowName, extracted, "session.activeFlow.slots");
    }

    this.dependencies.slots.mergeSlots(context.session.slots, extracted);
    return this.slotUpdate(null, extracted, "session.slots");
  }

  private slotUpdate(flowName: string | null, slots: Record<string, unknown>, prefix: string): StateToolResultUpdate {
    return {
      changes: Object.keys(slots).map((slotName) => ({
        path: `${prefix}.${slotName}`,
        source: "message",
        flowName,
        slotName
      })),
      slotUpdates: [{ flowName, slots }]
    };
  }

  private async getCurrentActiveSlot(context: RuntimeContext): Promise<string | undefined> {
    const activeFlow = context.session.activeFlow;
    if (activeFlow === undefined) return undefined;
    const flow = await this.getFlowDefinition(context.session.tenantId, activeFlow.flowName, activeFlow.flowVersion);
    return flow?.states[activeFlow.currentState]?.slot;
  }

  private async getFlowDefinition(
    tenantId: string,
    flowName: string,
    flowVersion?: number | undefined
  ): Promise<FlowDefinition | undefined> {
    if (this.dependencies.tenantRuntime !== undefined) {
      return this.dependencies.tenantRuntime.getFlowDefinition(tenantId, flowName, flowVersion);
    }

    return this.dependencies.flows.getByName(flowName);
  }

  private async extractValidSlots(
    text: string,
    requiredSlots: string[],
    currentSlot?: string | undefined
  ): Promise<Record<string, unknown>> {
    if (requiredSlots.length === 0) return {};
    const extracted = await this.dependencies.slots.extractSlots(text, requiredSlots, currentSlot);
    const validation = this.dependencies.slots.validateSlots(extracted);
    return validation.valid ? extracted : {};
  }

  private extractCustomerLastName(text: string): string | undefined {
    const normalized = text.trim().replace(/[\s，。！？!?、,.]/g, "");
    const explicit = /(?:免贵)?(?:我)?姓([\u4e00-\u9fa5]{1,4})/.exec(normalized);

    if (explicit !== null) {
      return this.pickLikelyLastName(explicit[1]);
    }

    return this.isLikelyLastName(normalized) ? normalized : undefined;
  }

  private pickLikelyLastName(value: string | undefined): string | undefined {
    if (value === undefined || value.length === 0) return undefined;
    const compound = value.slice(0, 2);
    if (this.isLikelyLastName(compound)) return compound;
    const single = value.slice(0, 1);
    return this.isLikelyLastName(single) ? single : undefined;
  }

  private isOnlyCustomerLastName(text: string, lastName: string): boolean {
    const normalized = text.trim().replace(/[\s，。！？!?、,.]/g, "");
    return new RegExp(`^(?:免贵)?(?:我)?姓${lastName}$`).test(normalized) || normalized === lastName;
  }

  private isLikelyLastName(value: string | undefined): value is string {
    if (value === undefined) return false;
    if (!/^[\u4e00-\u9fa5]{1,2}$/.test(value)) return false;
    const compoundLastNames = new Set(["欧阳", "司马", "上官", "诸葛", "东方", "尉迟", "公孙", "慕容", "令狐", "宇文"]);
    if (compoundLastNames.has(value)) return true;
    if (value.length !== 1) return false;
    return "赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹母".includes(value);
  }

  private updatePriceNegotiationState(context: RuntimeContext): StateChange[] {
    const policy = getConversationSkillPolicies(context.tenant.settings).priceNegotiation;
    const state = skillState(context, "priceNegotiation");
    const subjectKey = readConfiguredSlot(context, policy?.subjectKeySlot);
    const previousSubject = typeof state.subjectKey === "string" ? state.subjectKey : undefined;
    const lastRequestAt = typeof state.lastRequestAt === "string" ? Date.parse(state.lastRequestAt) : Number.NaN;
    const resetAfterMs = (policy?.resetAfterMinutes ?? 30) * 60 * 1000;
    const expired = !Number.isNaN(lastRequestAt) && Date.now() - lastRequestAt >= resetAfterMs;
    const subjectChanged = subjectKey !== undefined && previousSubject !== undefined && subjectKey !== previousSubject;

    if (expired || subjectChanged) {
      state.requestCount = 0;
      state.lastAction = undefined;
      state.lastOutcome = undefined;
      state.negotiation = undefined;
    }

    state.requestCount = typeof state.requestCount === "number" ? state.requestCount + 1 : 1;
    state.lastRequestAt = new Date().toISOString();
    context.temp.policyStateUpdateFlags = {
      ...context.temp.policyStateUpdateFlags,
      priceRequestCountIncremented: true
    };
    if (subjectKey !== undefined) state.subjectKey = subjectKey;
    this.updateNegotiationState(context, state);

    return [{ path: "session.policyState.skills.priceNegotiation", source: "message" }];
  }

  private nextLifecycleForPrimary(context: RuntimeContext, skillName: string, now: string) {
    const signals = context.temp.userSignal?.signals ?? [];
    const previous = readLifecycleState(context, skillName);
    if (signals.includes("disengagement")) return nextExitedLifecycleState(previous, now);
    if (signals.includes("trust_question") || signals.includes("side_question")) {
      return nextSuspendedLifecycleState(previous, now);
    }
    return nextUsedLifecycleState(previous, now);
  }

  private updateNegotiationState(context: RuntimeContext, state: Record<string, unknown>): void {
    const detection = context.temp.userSignal;
    const negotiation = isRecord(state.negotiation) ? state.negotiation : {};
    const entities = detection?.entities ?? {};

    negotiation.priceRequestCount = state.requestCount;
    if (entities.customerBudget !== undefined) negotiation.customerBudget = entities.customerBudget;
    if (entities.targetPrice !== undefined) negotiation.targetPrice = entities.targetPrice;
    if (entities.competitorPrice !== undefined) negotiation.competitorPrice = entities.competitorPrice;
    if (entities.competitorProduct !== undefined) negotiation.competitorProduct = entities.competitorProduct;
    if (entities.quantity !== undefined) negotiation.quantity = entities.quantity;
    negotiation.purchaseIntent = detection?.signals.includes("purchase_intent") === true ? "high" : "medium";
    negotiation.discountGiven = negotiation.discountGiven === true;
    negotiation.stage = this.negotiationStage(context);
    state.negotiation = negotiation;
  }

  private negotiationStage(context: RuntimeContext): string {
    const signals = context.temp.userSignal?.signals ?? [];
    if (signals.includes("disengagement")) return "handoff";
    if (signals.includes("budget_probe")) return "budget_probe";
    if (signals.includes("competitor_compare")) return "value_compare";
    if (signals.includes("purchase_intent")) return "alternative_offer";
    const state = skillState(context, "priceNegotiation");
    return typeof state.requestCount === "number" && state.requestCount >= 3 ? "firm_hold" : "first_objection";
  }

  private updateRhythmState(context: RuntimeContext): StateChange[] {
    const current = readRhythmState(context.session.policyState.rhythm);
    context.session.policyState.rhythm = updateRhythmForUserMessage(current, context.message.message, context.temp.userSignal);
    return [{ path: "session.policyState.rhythm", source: "message" }];
  }

  private isPriceNegotiationRequest(context: RuntimeContext): boolean {
    const signals = context.temp.userSignal?.signals ?? [];
    if (signals.some((signal) => ["price_objection", "budget_probe", "competitor_compare", "low_intent_bargaining"].includes(signal))) {
      return true;
    }
    const text = context.message.message;
    const normalized = text.trim().toLocaleLowerCase();
    return /(便宜|优惠|折扣|打折|降价|少点|最低价|再低|贵了|预算不够|砍价)/.test(normalized);
  }
}

function readRhythmState(value: unknown): ConversationRhythmState {
  const current = isRecord(value) ? value : {};
  const defaults = defaultConversationRhythmState();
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

function skillState(context: RuntimeContext, skillName: string): Record<string, unknown> {
  const skills = isRecord(context.session.policyState.skills)
    ? context.session.policyState.skills
    : {};
  context.session.policyState.skills = skills;
  const state = isRecord(skills[skillName]) ? skills[skillName] : {};
  skills[skillName] = state;
  return state;
}

function skillStateName(skillId: string): string {
  return skillId.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function handoffSupplementalFactMutations(text: string): Record<string, string | undefined> {
  const mutations: Record<string, string | undefined> = {};
  const quantity = lastMentionMutation(text, /(\d+)\s*(?:个|件|套|台|单|份)/g);
  if (quantity.matched) mutations.quantity = quantity.value;
  const color = lastMentionMutation(text, /(红色|蓝色|黑色|白色|绿色|黄色|灰色|银色|金色)/g);
  if (color.matched) mutations.color = color.value;
  if (/(?:颜色|色号)\s*(?:不要了?|取消|不需要)/.test(text)) mutations.color = undefined;
  const correction = /(?:规格|型号|尺寸)?\s*[A-Za-z0-9._×x*-]{1,40}\s*(?:改成|改为|调整为)\s*([A-Za-z0-9._×x*-]{1,40})/i
    .exec(text)?.[1];
  const specificationMatch = /(?:规格|型号|尺寸)\s*(?:是|为|要)?\s*[:：]?\s*([A-Za-z0-9._×x*-]{1,40})/i.exec(text);
  if (correction !== undefined) mutations.specification = correction;
  else if (specificationMatch?.[1] !== undefined) {
    mutations.specification = mentionNegated(text, specificationMatch.index, specificationMatch[0].length)
      ? undefined
      : specificationMatch[1];
  }
  if (/(?:规格|型号|尺寸)\s*(?:不要了?|取消|不需要)/.test(text)) mutations.specification = undefined;
  return mutations;
}

function lastMentionMutation(text: string, pattern: RegExp): {matched: boolean; value?: string | undefined} {
  let result: {matched: boolean; value?: string | undefined} = {matched: false};
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    result = mentionNegated(text, index, match[0].length)
      ? {matched: true, value: undefined}
      : {matched: true, value: match[1]};
  }
  return result;
}

function mentionNegated(text: string, index: number, length: number): boolean {
  const prefix = text.slice(Math.max(0, index - 10), index);
  const suffix = text.slice(index + length, index + length + 6);
  return /(?:不要|不是(?:要)?|别用|不选|取消)\s*$/.test(prefix) ||
    /^\s*(?:不要了?|取消|不需要|不是)/.test(suffix);
}

function isToolFailureResult(result: unknown): boolean {
  if (!isRecord(result)) return false;
  return result.success === false || typeof result.error === "string" && result.success !== true;
}
