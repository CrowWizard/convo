import { z } from "zod";
import type { FlowRuntimeState, FlowSnapshot } from "../flow/flow-types.js";
import type { CommercialEvidence, CommercialResolution } from "../policy/evidence/commercial-evidence.js";
import type { UserSignalDetection } from "../policy/signals/user-signal.js";
import type { IncomingMessage } from "../types/message.js";
import { createReferenceState, referenceStateSchema, type ReferenceState } from "../reference/reference-types.js";

export type CustomerChatContext = {
  history: Array<{ role: "user" | "assistant"; content: string }>;
  state?: {
    activeFlow?: { flowName: string; currentState: string };
    slots?: Record<string, string | number | boolean>;
    references?: Array<{ kind: string; display: string }>;
    userSignal?: {
      signals: string[];
      userMood?: string;
      isInterruptingActiveFlow: boolean;
      isAnsweringActiveSlot: boolean;
    };
  };
  historyStatus: "available" | "empty" | "unavailable";
};

export type TempState = {
  turnId?: string;
  toolResults: Record<string, unknown>;
  knowledgeResults: Record<string, unknown>[];
  commercialEvidence: CommercialEvidence[];
  commercialResolution?: CommercialResolution;
  commercialAttempted?: boolean;
  toolAttempted?: boolean;
  userSignal?: UserSignalDetection;
  customerChatContext?: CustomerChatContext;
  policyStateUpdateFlags?: {
    priceRequestCountIncremented?: boolean;
  };
  referenceTargetSlot?: string;
};

export type UserState = {
  id: string;
  tenantId: string;
  profile: Record<string, unknown>;
};

export type TenantState = {
  id: string;
  settings: Record<string, unknown>;
};

const flowRuntimeStateSchema: z.ZodType<FlowRuntimeState> = z.object({
  flowName: z.string().min(1),
  flowVersion: z.number().int().positive().optional(),
  currentState: z.string().min(1),
  slots: z.record(z.unknown()),
  completed: z.boolean()
});

const flowSnapshotSchema: z.ZodType<FlowSnapshot> = z.object({
  flowName: z.string().min(1),
  flowVersion: z.number().int().positive().optional(),
  currentState: z.string().min(1),
  slots: z.record(z.unknown())
});

export const sessionStateSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  userId: z.string().min(1),
  channel: z.string().min(1),
  activeFlow: flowRuntimeStateSchema.optional(),
  flowStates: z.record(flowRuntimeStateSchema).default({}),
  flowStack: z.array(flowSnapshotSchema).default([]),
  slots: z.record(z.unknown()).default({}),
  referenceState: referenceStateSchema.optional(),
  policyState: z.record(z.unknown()).default({}),
  metadata: z.record(z.unknown()).default({})
});

export type SessionState = z.infer<typeof sessionStateSchema>;

export type RuntimeContext = {
  message: IncomingMessage;
  temp: TempState;
  session: SessionState & { referenceState: ReferenceState };
  user: UserState;
  tenant: TenantState;
};

export function createSessionState(message: IncomingMessage): SessionState {
  return {
    id: message.sessionId,
    tenantId: message.tenantId,
    userId: message.userId,
    channel: message.channel,
    flowStates: {},
    flowStack: [],
    slots: {},
    referenceState: createReferenceState(),
    policyState: {},
    metadata: publicSessionMetadata(message.metadata)
  };
}

function publicSessionMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  if (metadata.isTest !== true) return {};
  return { isTest: true, source: typeof metadata.source === "string" ? metadata.source : "unknown" };
}

export function createRuntimeContext(
  message: IncomingMessage,
  session: SessionState,
  user: UserState,
  tenant: TenantState = { id: message.tenantId, settings: {} }
): RuntimeContext {
  if (session.referenceState === undefined) session.referenceState = createReferenceState();
  return {
    message,
    session: session as SessionState & { referenceState: ReferenceState },
    user,
    tenant,
    temp: {
      toolResults: {},
      knowledgeResults: [],
      commercialEvidence: []
    }
  };
}
