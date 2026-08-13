import type { AgentDecision } from "../agent/agent-runtime.js";
import { z } from "zod";

export const conversationActionSchema = z.enum([
  "answer_directly",
  "ask_slot",
  "clarify_intent",
  "continue_flow",
  "interrupt_flow",
  "call_tool",
  "handoff_to_human",
  "close_conversation",
  "safe_fallback",
  "label_then_probe",
  "empathize_then_redirect",
  "summarize_concern",
  "check_price_authority",
  "hold_price",
  "offer_alternative",
  "request_business_evaluation",
  "confirm_discount_offer",
  "provide_verified_evidence",
  "state_evidence_unavailable",
  "handoff_evidence_conflict",
  "acknowledge_price_concern",
  "ask_budget",
  "ask_quantity",
  "ask_competitor_context",
  "explain_value",
  "smalltalk_then_resume",
  "stop_asking_slot"
]);

export type ConversationAction = z.infer<typeof conversationActionSchema>;

export function actionFromAgentDecision(decision: AgentDecision | undefined): ConversationAction {
  if (decision === undefined) return "safe_fallback";

  switch (decision.type) {
    case "reply":
    case "call_knowledge":
      return "answer_directly";
    case "start_flow":
    case "continue_flow":
    case "skip_slot":
    case "resume_flow":
    case "update_slots":
      return "continue_flow";
    case "interrupt_flow":
      return "interrupt_flow";
    case "clear_active_flow":
      return "close_conversation";
  }
}
