import type { FlowStateDefinition } from "../flow/flow-types.js";

export class TransitionEvaluator {
  public evaluate(state: FlowStateDefinition, slots: Record<string, unknown>): string | undefined {
    if (state.transitions !== undefined && state.slot !== undefined) {
      const value = slots[state.slot];

      if (typeof value === "string") {
        return state.transitions[value] ?? state.transitions.default ?? state.next;
      }

      if (typeof value === "number" || typeof value === "boolean") {
        return state.transitions[String(value)] ?? state.transitions.default ?? state.next;
      }

      return state.transitions.default ?? state.next;
    }

    return state.next;
  }
}
