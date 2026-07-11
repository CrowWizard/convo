import type { ConversationAction } from "../runtime/conversation-action.js";
import type { CommercialEvidence, CommercialResolution } from "./evidence/commercial-evidence.js";

export type PolicyDecision = {
  primarySkill: string | null;
  supportingSkills: string[];
  suspendSkills: string[];
  action: ConversationAction;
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
};
