export type ConversationEventType =
  | "message_received"
  | "reply_sent"
  | "intent_detected"
  | "flow_started"
  | "flow_interrupted"
  | "flow_resumed"
  | "slot_updated"
  | "state_updated"
  | "state_transition"
  | "tool_called"
  | "tool_denied"
  | "tool_completed"
  | "tool_failed"
  | "policy_decided"
  | "flow_completed"
  | "reference_registered"
  | "reference_resolved"
  | "reference_ambiguous"
  | "reference_blocked";

export type ConversationEvent = {
  tenantId: string;
  conversationId: string;
  userId: string;
  sessionId: string;
  type: ConversationEventType;
  payload: Record<string, unknown>;
};
