import type { ConversationAction } from "../runtime/conversation-action.js";
import type { CommercialEvidence, CommercialResolution } from "./evidence/commercial-evidence.js";

export type PolicyDecision = {
  primarySkill: string | null;
  supportingSkills: string[];
  suspendSkills: string[];
  action: ConversationAction;
  requestedTools?: string[];
  /** @deprecated Skill 声明的期望工具，兼容旧事件字段；最终授权仍由 Flow policy.allowedTools + ToolPolicy 决定。 */
  allowedTools: string[];
  effectiveAllowedTools?: string[];
  constraints: string[];
  rendererHints: Record<string, unknown>;
  deterministicReply: string;
  replyParts?: string[];
  targetIntent?: string;
  evidence?: CommercialEvidence[];
  resolution?: CommercialResolution;
  reasonCodes: string[];
  responseStrategy?: {
    tone: "casual" | "warm" | "firm" | "professional";
    maxSentences: 1 | 2 | 3;
    maxQuestions: 0 | 1;
    shouldSoundHuman: true;
    avoidPhrases: string[];
  };
  statePatch?: {
    incrementPriceRequestCount?: boolean;
    markSlotIgnored?: string;
    pauseActiveSlot?: boolean;
    setHandoffPending?: boolean;
  };
  safetyConstraints?: string[];
};
