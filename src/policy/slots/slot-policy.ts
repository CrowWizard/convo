import type { FlowStateDefinition } from "../../flow/flow-types.js";
import type { ConversationRhythmState } from "../rhythm/conversation-rhythm.js";

export type SlotSensitivity = "low" | "medium" | "high";

export type SlotState = {
  name: string;
  required: boolean;
  sensitivity: SlotSensitivity;
  askCount: number;
  ignoredCount: number;
  lastAskedAt?: string;
  alternatives: string[];
  canSkip: boolean;
  reasonRequired?: string;
  value?: unknown;
};

export type SlotPolicyDecision =
  | "ask_once"
  | "explain_and_ask"
  | "offer_alternative"
  | "skip_slot"
  | "pause_slot_collection"
  | "handoff";

export type SlotPolicyResult = {
  decision: SlotPolicyDecision;
  reply?: string;
};

export function buildSlotState(
  slotName: string,
  state: FlowStateDefinition,
  policyState: Record<string, unknown>,
  value: unknown
): SlotState {
  const slotPolicy = isRecord(policyState.slots) ? policyState.slots : {};
  const stored = isRecord(slotPolicy[slotName]) ? slotPolicy[slotName] : {};
  const metadata = state.slotPolicy;

  const result: SlotState = {
    name: slotName,
    required: metadata?.required ?? true,
    sensitivity: metadata?.sensitivity ?? "low",
    askCount: typeof stored.askCount === "number" ? stored.askCount : 0,
    ignoredCount: typeof stored.ignoredCount === "number" ? stored.ignoredCount : 0,
    alternatives: metadata?.alternatives ?? [],
    canSkip: metadata?.canSkip ?? false,
    value
  };
  if (typeof stored.lastAskedAt === "string") result.lastAskedAt = stored.lastAskedAt;
  if (metadata?.reasonRequired !== undefined) result.reasonRequired = metadata.reasonRequired;
  return result;
}

export function decideSlotPolicy(slot: SlotState, rhythm: ConversationRhythmState | undefined): SlotPolicyResult {
  if (rhythm !== undefined && (rhythm.frictionScore >= 2 || rhythm.userAvoidanceStreak >= 1 || rhythm.botQuestionStreak >= 2)) {
    return { decision: "pause_slot_collection", reply: "这个先不急，我先按您刚才说的记录，后面需要时再补充。" };
  }

  if (slot.ignoredCount >= 2 || slot.askCount >= 3) {
    if (slot.canSkip && !slot.required) return { decision: "skip_slot" };
    return { decision: "pause_slot_collection", reply: "这个信息可以稍后再补，我先不反复追问。" };
  }

  if (slot.askCount >= 1 && slot.alternatives.length > 0) {
    return { decision: "offer_alternative", reply: `如果不方便完整说明，也可以先从${slot.alternatives.join("、")}里选一个。` };
  }

  if (slot.askCount >= 1) {
    return { decision: "explain_and_ask" };
  }

  return { decision: "ask_once" };
}

export function recordSlotAsked(policyState: Record<string, unknown>, slotName: string): void {
  const slots = isRecord(policyState.slots) ? policyState.slots : {};
  policyState.slots = slots;
  const state = isRecord(slots[slotName]) ? slots[slotName] : {};
  state.askCount = typeof state.askCount === "number" ? state.askCount + 1 : 1;
  state.lastAskedAt = new Date().toISOString();
  slots[slotName] = state;
}

export function recordSlotIgnored(policyState: Record<string, unknown>, slotName: string): void {
  const slots = isRecord(policyState.slots) ? policyState.slots : {};
  policyState.slots = slots;
  const state = isRecord(slots[slotName]) ? slots[slotName] : {};
  state.ignoredCount = typeof state.ignoredCount === "number" ? state.ignoredCount + 1 : 1;
  slots[slotName] = state;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
