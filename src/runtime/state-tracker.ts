import { FlowRegistry } from "../flow/flow-registry.js";
import type { FlowDefinition } from "../flow/flow-types.js";
import {
  getConversationSkillPolicies,
  readConfiguredSlot
} from "../policy/skills/tenant-skill-policy.js";
import type { PolicyDecision } from "../policy/policy-decision.js";
import { SlotManager } from "../slot/slot-manager.js";
import type { TenantRuntimeConfigResolver } from "./tenant-runtime-config.js";
import type { RuntimeContext } from "./runtime-context.js";

const SERVICE_CONTEXT_SLOTS = [
  "service_need",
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

    if (this.isPriceNegotiationRequest(context.message.message)) {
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
      changes.push({ path: "session.policyState.skills.priceNegotiation", source: "message" });
    }

    if (decision.supportingSkills.includes("empathy") && decision.replyParts !== undefined && decision.replyParts.length > 1) {
      const state = skillState(context, "empathy");
      state.lastUsedAt = now;
      changes.push({ path: "session.policyState.skills.empathy.lastUsedAt", source: "message" });
    }

    if (decision.action === "handoff_evidence_conflict" || decision.action === "handoff_to_human") {
      const handoff = this.markPendingHandoff(context, decision.reasonCodes.at(-1) ?? decision.action, "message");
      changes.push(...handoff.changes);
    }

    return { changes, slotUpdates: [] };
  }

  public markPendingHandoff(
    context: RuntimeContext,
    reason: string,
    source: StateChange["source"]
  ): StateToolResultUpdate {
    context.session.policyState.handoff = {
      status: "pending",
      reason,
      requestedAt: new Date().toISOString()
    };
    return {
      changes: [{ path: "session.policyState.handoff", source }],
      slotUpdates: []
    };
  }

  public applyToolResults(
    context: RuntimeContext,
    toolName: string,
    toolResult: unknown
  ): StateToolResultUpdate {
    context.temp.toolResults[toolName] = toolResult;

    return {
      changes: [{ path: `temp.toolResults.${toolName}`, source: "tool", toolName }],
      slotUpdates: []
    };
  }

  private async extractMessageContextSlots(context: RuntimeContext): Promise<StateToolResultUpdate> {
    const currentSlot = await this.getCurrentActiveSlot(context);
    const extracted = await this.extractValidSlots(context.message.message, SERVICE_CONTEXT_SLOTS, currentSlot);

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
    }

    state.requestCount = typeof state.requestCount === "number" ? state.requestCount + 1 : 1;
    state.lastRequestAt = new Date().toISOString();
    if (subjectKey !== undefined) state.subjectKey = subjectKey;

    return [{ path: "session.policyState.skills.priceNegotiation", source: "message" }];
  }

  private isPriceNegotiationRequest(text: string): boolean {
    const normalized = text.trim().toLocaleLowerCase();
    return /(便宜|优惠|折扣|打折|降价|少点|最低价|再低|贵了|预算不够|砍价)/.test(normalized);
  }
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
