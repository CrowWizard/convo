import { randomUUID } from "node:crypto";
import type { FsmAdvanceResult } from "../fsm/fsm-engine.js";
import type { FlowDefinition } from "../flow/flow-types.js";
import type { ConversationEventStore } from "../storage/postgres/conversation-event-store.js";
import type { ConversationEventType } from "../types/events.js";
import type { RuntimeContext } from "./runtime-context.js";
import type { StateToolResultUpdate, StateUpdateResult } from "./state-tracker.js";

export type EventRecorderDependencies = {
  events: ConversationEventStore;
};

export class EventRecorder {
  public constructor(private readonly dependencies: EventRecorderDependencies) {}

  public async record(context: RuntimeContext, type: ConversationEventType, payload: Record<string, unknown>): Promise<void> {
    await this.dependencies.events.record({
      tenantId: context.session.tenantId,
      conversationId: this.conversationId(context),
      userId: context.session.userId,
      sessionId: context.session.id,
      type,
      payload: { turnId: this.turnId(context), ...sanitizeEventPayload(payload) }
    });
  }

  public async recordPolicyDecision(context: RuntimeContext, payload: Record<string, unknown>): Promise<void> {
    await this.record(context, "policy_decided", { decisionId: randomUUID(), ...payload });
  }

  public createToolCallId(): string {
    return randomUUID();
  }

  public async recordStateTransition(context: RuntimeContext, flow: FlowDefinition, result: FsmAdvanceResult): Promise<void> {
    await this.record(context, "state_transition", {
      flowName: flow.name,
      flowVersion: context.session.activeFlow?.flowVersion,
      stateName: result.stateName,
      resultType: result.type
    });
  }

  public async recordStateUpdate(context: RuntimeContext, update: StateUpdateResult | StateToolResultUpdate): Promise<void> {
    for (const slotUpdate of update.slotUpdates) {
      await this.record(context, "slot_updated", slotUpdate);
    }

    if (update.changes.length > 0) {
      await this.record(context, "state_updated", { changes: update.changes });
    }
  }

  public conversationId(context: RuntimeContext): string {
    const existing = context.session.metadata.conversationId;

    if (typeof existing === "string" && isUuid(existing)) return existing;

    const created = randomUUID();
    context.session.metadata.conversationId = created;
    return created;
  }

  private turnId(context: RuntimeContext): string {
    if (context.temp.turnId !== undefined) return context.temp.turnId;

    const created = randomUUID();
    context.temp.turnId = created;
    return created;
  }
}

function sanitizeEventPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const sensitiveKeys = new Set(["service_address", "contact_info", "email", "phone", "orderId", "address", "authorization", "headers"]);
  return sanitizeRecord(payload, sensitiveKeys);
}

function sanitizeRecord(value: Record<string, unknown>, sensitiveKeys: Set<string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    if (sensitiveKeys.has(key)) return [key, "[redacted]"];
    if (Array.isArray(item)) return [key, item.map((entry) => sanitizeUnknown(entry, sensitiveKeys))];
    return [key, sanitizeUnknown(item, sensitiveKeys)];
  }));
}

function sanitizeUnknown(value: unknown, sensitiveKeys: Set<string>): unknown {
  if (typeof value === "string") return sanitizeText(value);
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map((item) => sanitizeUnknown(item, sensitiveKeys));
  return sanitizeRecord(value as Record<string, unknown>, sensitiveKeys);
}

function sanitizeText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email-redacted]")
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, "[phone-redacted]")
    .replace(/\b(?:[A-Z]{1,6}[-_])?[A-Z0-9]{6,32}\b/g, (match) => /\d/.test(match) ? "[id-redacted]" : match);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
