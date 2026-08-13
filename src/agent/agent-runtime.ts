import type { RuntimeContext } from "../runtime/runtime-context.js";
import type { PolicyDecision } from "../policy/policy-decision.js";
import type { ReplyHint } from "../intent/intent-recognition-adapter.js";

export type AgentDecision =
  | { type: "update_slots"; flowName: string; slots: Record<string, unknown> }
  | { type: "call_knowledge"; query: string; fallbackReply: string }
  | {
      type: "start_flow";
      flowName: string;
      intent: string;
      confidence: number;
      initialSlots?: Record<string, unknown>;
      replyHint?: ReplyHint;
      secondaryIntents?: string[];
    }
  | {
      type: "interrupt_flow";
      fromFlowName: string;
      toFlowName: string;
      intent: string;
      confidence: number;
      currentFlowSlots: Record<string, unknown>;
      targetFlowSlots: Record<string, unknown>;
      replyHint?: ReplyHint;
    }
  | { type: "continue_flow"; flowName: string }
  | { type: "skip_slot"; flowName: string; slotName: string; nextState: string }
  | { type: "resume_flow" }
  | { type: "clear_active_flow"; reason: string }
  | { type: "reply"; reply: string };

export type AgentPlan = {
  decisions: AgentDecision[];
  policy?: PolicyDecision;
};

export interface AgentRuntime {
  decide(context: RuntimeContext): Promise<AgentPlan>;
}
