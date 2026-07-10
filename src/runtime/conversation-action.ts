import type { AgentDecision } from "../agent/agent-runtime.js";

export type ConversationAction =
  | "answer_directly"
  | "ask_slot"
  | "clarify_intent"
  | "continue_flow"
  | "interrupt_flow"
  | "call_tool"
  | "handoff_to_human"
  | "close_conversation"
  | "safe_fallback";

export function actionFromAgentDecision(decision: AgentDecision | undefined): ConversationAction {
  if (decision === undefined) return "safe_fallback";

  switch (decision.type) {
    case "reply":
    case "call_knowledge":
      return "answer_directly";
    case "start_flow":
    case "continue_flow":
    case "update_slots":
      return "continue_flow";
    case "interrupt_flow":
      return "interrupt_flow";
    case "clear_active_flow":
      return "close_conversation";
  }
}
