import { randomUUID } from "node:crypto";
import type { AgentDecision, AgentPlan, AgentRuntime } from "../agent/agent-runtime.js";
import { FsmEngine, type FsmAdvanceResult } from "../fsm/fsm-engine.js";
import { FlowRegistry } from "../flow/flow-registry.js";
import type { FlowDefinition } from "../flow/flow-types.js";
import type { KnowledgeProvider } from "../knowledge/knowledge-provider.js";
import { SlotManager } from "../slot/slot-manager.js";
import { FlowStackManager } from "../stack/flow-stack-manager.js";
import type { ConversationEventStore } from "../storage/postgres/conversation-event-store.js";
import type { FlowResultStore } from "../storage/postgres/flow-result-store.js";
import type { UserStore } from "../storage/postgres/user-store.js";
import type { SessionStore } from "../storage/redis/session-store.js";
import { ToolExecutor } from "../tools/tool-executor.js";
import type { ConversationEventType } from "../types/events.js";
import type { IncomingMessage } from "../types/message.js";
import type { RuntimeReply } from "../types/reply.js";
import { createRuntimeContext, createSessionState, type RuntimeContext } from "./runtime-context.js";
import type { TenantRuntimeConfigResolver } from "./tenant-runtime-config.js";

export type RuntimeServiceDependencies = {
  sessions: SessionStore;
  users: UserStore;
  events: ConversationEventStore;
  flowResults: FlowResultStore;
  flows: FlowRegistry;
  fsm: FsmEngine;
  stack: FlowStackManager;
  slots: SlotManager;
  knowledge: KnowledgeProvider;
  tools: ToolExecutor;
  agent: AgentRuntime;
  tenantRuntime?: TenantRuntimeConfigResolver;
};

export class TenantNotActiveError extends Error {
  public readonly code = "tenant_not_active";
  public readonly statusCode = 403;

  public constructor(tenantId: string) {
    super(`Tenant is not active: ${tenantId}`);
  }
}

export class RuntimeService {
  public constructor(private readonly dependencies: RuntimeServiceDependencies) {}

  public async handleMessage(message: IncomingMessage): Promise<RuntimeReply> {
    const tenant = await this.dependencies.tenantRuntime?.getActiveTenant(message.tenantId);

    if (this.dependencies.tenantRuntime !== undefined && tenant === undefined) {
      throw new TenantNotActiveError(message.tenantId);
    }

    const loadedSession = await this.dependencies.sessions.loadSession(message.tenantId, message.sessionId);
    const session = loadedSession ?? createSessionState(message);
    const user = await this.dependencies.users.getOrCreateUser(message.tenantId, message.userId);
    const context = createRuntimeContext(message, session, user, {
      id: message.tenantId,
      settings: tenant?.settings ?? {}
    });

    await this.record(context, "message_received", { channel: message.channel, message: message.message });

    const plan = await this.dependencies.agent.decide(context);
    const reply = await this.executePlan(plan, context);
    await this.dependencies.sessions.saveSession(context.session);
    await this.record(context, "reply_sent", { reply });

    return {
      reply,
      state: this.toPublicState(context)
    };
  }

  private async executePlan(plan: AgentPlan, context: RuntimeContext): Promise<string> {
    for (const decision of plan.decisions) {
      const reply = await this.executeDecision(decision, context);

      if (reply !== undefined) {
        return reply;
      }
    }

    return "我暂时无法处理这个请求。";
  }

  private async executeDecision(decision: AgentDecision, context: RuntimeContext): Promise<string | undefined> {
    switch (decision.type) {
      case "update_slots":
        await this.updateSlots(decision.flowName, decision.slots, context);
        return undefined;
      case "start_flow":
        return this.startFlow(decision, context);
      case "interrupt_flow":
        return this.interruptFlow(decision, context);
      case "continue_flow":
        return this.continueFlow(decision.flowName, context);
      case "clear_active_flow":
        await this.clearActiveFlow(decision.reason, context);
        return undefined;
      case "call_knowledge":
        return this.callKnowledge(decision.query, decision.fallbackReply, context);
      case "reply":
        return this.renderReply(decision.reply, context);
    }
  }

  private async updateSlots(flowName: string, slots: Record<string, unknown>, context: RuntimeContext): Promise<void> {
    const activeFlow = context.session.activeFlow;

    if (activeFlow === undefined || activeFlow.flowName !== flowName) {
      return;
    }

    this.dependencies.slots.mergeSlots(activeFlow.slots, slots);
    this.dependencies.slots.mergeSlots(context.session.slots, slots);

    if (Object.keys(slots).length > 0) {
      await this.record(context, "slot_updated", { flowName, slots });
    }
  }

  private async startFlow(decision: Extract<AgentDecision, { type: "start_flow" }>, context: RuntimeContext): Promise<string> {
    const flow = await this.getFlowDefinition(context.session.tenantId, decision.flowName);
    const flowVersion = await this.dependencies.tenantRuntime?.getPublishedFlowVersion(context.session.tenantId, decision.flowName);

    if (flow === undefined) {
      return "当前流程配置不存在，请重新开始。";
    }

    await this.record(context, "intent_detected", { intent: decision.intent, confidence: decision.confidence });
    this.dependencies.fsm.startFlow(flow, context.session, flowVersion);
    await this.record(context, "flow_started", { flowName: flow.name, flowVersion, intent: flow.intent });

    if (decision.initialSlots !== undefined && Object.keys(decision.initialSlots).length > 0) {
      await this.updateSlots(flow.name, decision.initialSlots, context);
    }

    return this.runActiveFlow(flow, context);
  }

  private async interruptFlow(decision: Extract<AgentDecision, { type: "interrupt_flow" }>, context: RuntimeContext): Promise<string> {
    const nextFlow = await this.getFlowDefinition(context.session.tenantId, decision.toFlowName);
    const flowVersion = await this.dependencies.tenantRuntime?.getPublishedFlowVersion(context.session.tenantId, decision.toFlowName);

    if (nextFlow === undefined) {
      return "当前流程配置不存在，请重新开始。";
    }

    if (Object.keys(decision.currentFlowSlots).length > 0) {
      await this.updateSlots(decision.fromFlowName, decision.currentFlowSlots, context);
    }

    await this.record(context, "intent_detected", { intent: decision.intent, confidence: decision.confidence });
    await this.record(context, "flow_interrupted", { from: decision.fromFlowName, to: decision.toFlowName });
    this.dependencies.stack.pushFlow(context.session, nextFlow, flowVersion);
    await this.record(context, "flow_started", { flowName: nextFlow.name, flowVersion, intent: nextFlow.intent });

    if (Object.keys(decision.targetFlowSlots).length > 0) {
      await this.updateSlots(nextFlow.name, decision.targetFlowSlots, context);
    }

    return this.runActiveFlow(nextFlow, context);
  }

  private async continueFlow(flowName: string, context: RuntimeContext): Promise<string> {
    const flow = await this.getFlowDefinition(context.session.tenantId, flowName, context.session.activeFlow?.flowVersion);

    if (flow === undefined) {
      delete context.session.activeFlow;
      delete context.session.flowStates[flowName];
      return "当前流程配置不存在，请重新开始。";
    }

    return this.runActiveFlow(flow, context);
  }

  private async clearActiveFlow(reason: string, context: RuntimeContext): Promise<void> {
    const activeFlow = context.session.activeFlow;

    if (activeFlow !== undefined) {
      delete context.session.flowStates[activeFlow.flowName];
    }

    delete context.session.activeFlow;
    context.session.flowStack = [];
    await this.record(context, "flow_completed", { reason });
  }

  private async callKnowledge(query: string, fallbackReply: string, context: RuntimeContext): Promise<string> {
    const knowledge = await this.dependencies.knowledge.search(query, context);
    context.temp.knowledgeResults = knowledge;

    return knowledge[0]?.content ?? fallbackReply;
  }

  private async runActiveFlow(flow: FlowDefinition, context: RuntimeContext): Promise<string> {
    for (let step = 0; step < 10; step += 1) {
      const result = this.dependencies.fsm.advance(flow, context.session);
      await this.recordStateTransition(context, flow, result);

      if (result.type === "prompt") {
        return this.renderReply(result.reply, context);
      }

      if (result.type === "completed") {
        return this.completeFlow(flow, context, this.renderReply(result.reply, context));
      }

      const toolReply = await this.executeToolStep(flow, context, result);

      if (toolReply !== undefined) {
        return toolReply;
      }
    }

    return "流程步骤过多，已暂停以避免循环。";
  }

  private async executeToolStep(flow: FlowDefinition, context: RuntimeContext, result: Extract<FsmAdvanceResult, { type: "tool" }>): Promise<string | undefined> {
    const input = this.resolveToolInput(result.input, context);
    await this.record(context, "tool_called", { toolName: result.toolName, input });
    const toolResult = await this.dependencies.tools.execute(result.toolName, input, context);
    await this.record(context, "tool_completed", { toolName: result.toolName, result: toolResult });

    if (result.nextState !== undefined) {
      this.dependencies.fsm.moveToState(flow, context.session, result.nextState);
    } else {
      this.dependencies.fsm.complete(flow, context.session);
    }

    return this.extractToolReply(toolResult);
  }

  private extractToolReply(result: unknown): string | undefined {
    if (typeof result !== "object" || result === null) {
      return undefined;
    }

    const reply = (result as Record<string, unknown>).reply;
    return typeof reply === "string" && reply.length > 0 ? reply : undefined;
  }

  private async completeFlow(flow: FlowDefinition, context: RuntimeContext, reply: string): Promise<string> {
    const flowSlots = context.session.activeFlow?.slots ?? {};
    const flowVersion = context.session.activeFlow?.flowVersion;
    const mergedSlots = { ...context.session.slots, ...flowSlots };

    this.dependencies.fsm.complete(flow, context.session);
    await this.record(context, "flow_completed", { flowName: flow.name });

    try {
      await this.dependencies.flowResults.save({
        tenantId: context.session.tenantId,
        conversationId: this.conversationId(context),
        userId: context.session.userId,
        flowName: flow.name,
        intent: flow.intent,
        slots: mergedSlots,
        status: "completed",
        metadata: flowVersion === undefined ? {} : { flowVersion }
      });
    } catch {
      await this.record(context, "flow_completed", { flowName: flow.name, error: "flow_result_persist_failed" });
    }

    const resumedFlow = this.dependencies.stack.resumePreviousFlow(context.session);

    if (resumedFlow !== undefined) {
      await this.record(context, "flow_resumed", { flowName: resumedFlow });
    }

    return reply;
  }

  private resolveToolInput(input: Record<string, unknown>, context: RuntimeContext): Record<string, unknown> {
    const resolved: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(input)) {
      if (typeof value === "string" && value.startsWith("$slots.")) {
        const slotName = value.slice("$slots.".length);
        const slotValue = context.session.activeFlow?.slots[slotName] ?? context.session.slots[slotName];

        if (slotValue !== undefined && slotValue !== null) {
          resolved[key] = slotValue;
        }
      } else {
        if (value !== undefined && value !== null) {
          resolved[key] = value;
        }
      }
    }

    return resolved;
  }

  private renderReply(reply: string, context: RuntimeContext): string {
    return reply.replace(/\$slots\.([A-Za-z0-9_]+)/g, (_match, slotName: string) => {
      const value = context.session.activeFlow?.slots[slotName] ?? context.session.slots[slotName];

      if (value === undefined || value === null) {
        return "";
      }

      if (typeof value === "string") {
        return value;
      }

      return JSON.stringify(value);
    });
  }

  private async recordStateTransition(context: RuntimeContext, flow: FlowDefinition, result: FsmAdvanceResult): Promise<void> {
    await this.record(context, "state_transition", {
      flowName: flow.name,
      flowVersion: context.session.activeFlow?.flowVersion,
      stateName: result.stateName,
      resultType: result.type
    });
  }

  private async getFlowDefinition(
    tenantId: string,
    flowName: string,
    flowVersion?: number
  ): Promise<FlowDefinition | undefined> {
    if (this.dependencies.tenantRuntime !== undefined) {
      return this.dependencies.tenantRuntime.getFlowDefinition(tenantId, flowName, flowVersion);
    }

    return this.dependencies.flows.getByName(flowName);
  }

  private async record(context: RuntimeContext, type: ConversationEventType, payload: Record<string, unknown>): Promise<void> {
    await this.dependencies.events.record({
      tenantId: context.session.tenantId,
      conversationId: this.conversationId(context),
      userId: context.session.userId,
      sessionId: context.session.id,
      type,
      payload
    });
  }

  private conversationId(context: RuntimeContext): string {
    const existing = context.session.metadata.conversationId;

    if (typeof existing === "string" && isUuid(existing)) {
      return existing;
    }

    const created = randomUUID();
    context.session.metadata.conversationId = created;
    return created;
  }

  private toPublicState(context: RuntimeContext): Record<string, unknown> {
    return {
      sessionId: context.session.id,
      tenantId: context.session.tenantId,
      activeFlow: context.session.activeFlow === undefined ? null : {
        flowName: context.session.activeFlow.flowName,
        flowVersion: context.session.activeFlow.flowVersion,
        currentState: context.session.activeFlow.currentState,
        slots: context.session.activeFlow.slots
      },
      flowStack: context.session.flowStack.map((snapshot) => ({
        flowName: snapshot.flowName,
        flowVersion: snapshot.flowVersion,
        currentState: snapshot.currentState
      })),
      slots: context.session.slots,
      toolResults: context.temp.toolResults
    };
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
