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
      payload: { turnId: this.turnId(context), ...payload }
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

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
