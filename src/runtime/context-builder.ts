import { UserSignalDetector } from "../policy/signals/user-signal-detector.js";
import { slotReferenceSpecs } from "../reference/slot-reference-spec.js";
import type { FlowRegistry } from "../flow/flow-registry.js";
import type { UserStore } from "../storage/postgres/user-store.js";
import type { ConversationEventStore, DialogueMessage } from "../storage/postgres/conversation-event-store.js";
import type { SessionStore } from "../storage/redis/session-store.js";
import type { IncomingMessage } from "../types/message.js";
import {
  createRuntimeContext,
  createSessionState,
  type CustomerChatContext,
  type RuntimeContext
} from "./runtime-context.js";
import { SessionUserMismatchError, TenantNotActiveError } from "./runtime-errors.js";
import type { TenantRuntimeConfigResolver } from "./tenant-runtime-config.js";

export type ContextBuilderDependencies = {
  sessions: SessionStore;
  users: UserStore;
  events?: ConversationEventStore | undefined;
  flows?: FlowRegistry | undefined;
  tenantRuntime?: TenantRuntimeConfigResolver | undefined;
};

export class ContextBuilder {
  private readonly userSignalDetector = new UserSignalDetector();
  private readonly highSensitivitySlots: Set<string>;

  public constructor(private readonly dependencies: ContextBuilderDependencies) {
    this.highSensitivitySlots = new Set(
      (dependencies.flows?.list() ?? []).flatMap((flow) => Object.values(flow.states)
        .filter((state) => state.slotPolicy?.sensitivity === "high")
        .flatMap((state) => state.slot === undefined ? [] : [state.slot]))
    );
  }

  public async build(message: IncomingMessage): Promise<RuntimeContext> {
    const tenant = await this.dependencies.tenantRuntime?.getActiveTenant(message.tenantId);

    if (this.dependencies.tenantRuntime !== undefined && tenant === undefined) {
      throw new TenantNotActiveError(message.tenantId);
    }

    const loadedSession = await this.dependencies.sessions.loadSession(message.tenantId, message.sessionId);
    if (loadedSession !== undefined && loadedSession.userId !== message.userId) {
      throw new SessionUserMismatchError(message.sessionId);
    }
    const session = loadedSession ?? createSessionState(message);
    const user = await this.dependencies.users.getOrCreateUser(message.tenantId, message.userId);
    const context = createRuntimeContext(message, session, user, {
      id: message.tenantId,
      settings: tenant?.settings ?? {}
    });
    context.temp.userSignal = this.userSignalDetector.detect(context);
    context.temp.customerChatContext = await this.buildCustomerChatContext(context);
    return context;
  }

  private async buildCustomerChatContext(context: RuntimeContext): Promise<CustomerChatContext> {
    const state = buildSafeState(context, this.highSensitivitySlots);
    const conversationId = context.session.metadata.conversationId;

    if (this.dependencies.events === undefined || !isUuid(conversationId)) {
      return customerChatContext([], state, "empty");
    }

    try {
      const dialogue = await this.dependencies.events.listRecentDialogue({
        tenantId: context.message.tenantId,
        conversationId,
        limit: 12
      });
      const history = selectHistory(dialogue);
      return customerChatContext(history, state, history.length === 0 ? "empty" : "available");
    } catch (error) {
      console.error("[ContextBuilder] 历史读取失败，已降级:", error instanceof Error ? error.name : "unknown");
      return customerChatContext([], state, "unavailable");
    }
  }

}

const SLOT_DENYLIST = new Set(["service_address", "contact_info", "email"]);
const MAX_SLOT_FIELDS = 40;
const MAX_SLOT_VALUE_LENGTH = 500;
const MAX_SLOT_TOTAL_LENGTH = 4_000;
const MAX_REFERENCE_COUNT = 20;
const MAX_REFERENCE_DISPLAY_LENGTH = 500;

function buildSafeState(
  context: RuntimeContext,
  highSensitivitySlots: Set<string>
): CustomerChatContext["state"] {
  const activeFlow = context.session.activeFlow === undefined ? undefined : {
    flowName: context.session.activeFlow.flowName,
    currentState: context.session.activeFlow.currentState
  };
  const slots = safeSlots(context, highSensitivitySlots);
  const references = context.session.referenceState.entities
    .filter((entity) => entity.sensitivity !== "high")
    .slice(-MAX_REFERENCE_COUNT)
    .map((entity) => ({ kind: entity.kind, display: entity.display.slice(0, MAX_REFERENCE_DISPLAY_LENGTH) }));
  const signal = context.temp.userSignal;
  const userSignal = signal === undefined ? undefined : {
    signals: [...signal.signals],
    ...(signal.userMood === undefined ? {} : { userMood: signal.userMood }),
    isInterruptingActiveFlow: signal.isInterruptingActiveFlow,
    isAnsweringActiveSlot: signal.isAnsweringActiveSlot
  };
  const state = {
    ...(activeFlow === undefined ? {} : { activeFlow }),
    ...(Object.keys(slots).length === 0 ? {} : { slots }),
    ...(references.length === 0 ? {} : { references }),
    ...(userSignal === undefined ? {} : { userSignal })
  };

  return Object.keys(state).length > 0 ? state : undefined;
}

function customerChatContext(
  history: CustomerChatContext["history"],
  state: CustomerChatContext["state"],
  historyStatus: CustomerChatContext["historyStatus"]
): CustomerChatContext {
  return { history, ...(state === undefined ? {} : { state }), historyStatus };
}

function safeSlots(
  context: RuntimeContext,
  highSensitivitySlots: Set<string>
): Record<string, string | number | boolean> {
  const merged = { ...context.session.slots, ...context.session.activeFlow?.slots };
  const result: Record<string, string | number | boolean> = {};
  let totalLength = 0;

  for (const [key, value] of Object.entries(merged)) {
    if (Object.keys(result).length >= MAX_SLOT_FIELDS || isHighSensitivitySlot(key, highSensitivitySlots)) continue;
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") continue;
    const safeValue = typeof value === "string" ? value.slice(0, MAX_SLOT_VALUE_LENGTH) : value;
    const valueLength = String(safeValue).length;
    if (totalLength + key.length + valueLength > MAX_SLOT_TOTAL_LENGTH) continue;
    result[key] = safeValue;
    totalLength += key.length + valueLength;
  }

  return result;
}

function isHighSensitivitySlot(key: string, highSensitivitySlots: Set<string>): boolean {
  return SLOT_DENYLIST.has(key.toLowerCase()) ||
    highSensitivitySlots.has(key) ||
    slotReferenceSpecs[key]?.sensitivity === "high";
}

function isUuid(value: unknown): value is string {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function selectHistory(dialogue: DialogueMessage[]): CustomerChatContext["history"] {
  const normalized = dialogue.map((item) => ({
    role: item.role,
    content: item.content.replace(/\r\n?/g, "\n").slice(0, 1_200)
  })).filter((item) => item.content.trim().length > 0);
  const selected: CustomerChatContext["history"] = [];
  let totalLength = 0;

  for (let index = normalized.length - 1; index >= 0 && selected.length < 12; index -= 1) {
    const item = normalized[index];
    if (item === undefined || totalLength + item.content.length > 8_000) break;
    selected.push(item);
    totalLength += item.content.length;
  }

  return selected.reverse();
}
