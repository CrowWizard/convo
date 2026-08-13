import type { AgentDecision, AgentPlan } from "../agent/agent-runtime.js";
import type { FlowDefinition } from "../flow/flow-types.js";
import { FlowRegistry } from "../flow/flow-registry.js";
import type { KnowledgeProvider } from "../knowledge/knowledge-provider.js";
import { SlotManager } from "../slot/slot-manager.js";
import { FlowStackManager } from "../stack/flow-stack-manager.js";
import { FsmEngine } from "../fsm/fsm-engine.js";
import type { RuntimeContext } from "./runtime-context.js";
import type { TenantRuntimeConfigResolver } from "./tenant-runtime-config.js";
import { EventRecorder } from "./event-recorder.js";
import { ResponseRenderer } from "./response-renderer.js";
import type { ReplyHint } from "../intent/intent-recognition-adapter.js";
import { isSafeReplyHint } from "../slot/service-slot-policy.js";

export type ActionExecutorDependencies = {
  flows: FlowRegistry;
  fsm: FsmEngine;
  stack: FlowStackManager;
  slots: SlotManager;
  knowledge: KnowledgeProvider;
  eventRecorder: EventRecorder;
  responseRenderer: ResponseRenderer;
  tenantRuntime?: TenantRuntimeConfigResolver | undefined;
  runActiveFlow: (flow: FlowDefinition, context: RuntimeContext) => Promise<string>;
};

export class ActionExecutor {
  public constructor(private readonly dependencies: ActionExecutorDependencies) {}

  public async executePlan(plan: AgentPlan, context: RuntimeContext): Promise<string> {
    let firstReply: string | undefined;

    for (const decision of plan.decisions) {
      const reply = await this.executeDecision(decision, context);

      if (reply !== undefined) {
        firstReply ??= reply;
      }
    }

    return firstReply ?? "我暂时无法处理这个请求。";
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
      case "skip_slot":
        return this.skipSlot(decision, context);
      case "resume_flow":
        return this.resumeFlow(context);
      case "clear_active_flow":
        await this.clearActiveFlow(decision.reason, context);
        return undefined;
      case "call_knowledge":
        return this.callKnowledge(decision.query, decision.fallbackReply, context);
      case "reply":
        return this.dependencies.responseRenderer.renderReply(decision.reply, context);
    }
  }

  private async updateSlots(flowName: string, slots: Record<string, unknown>, context: RuntimeContext): Promise<void> {
    const activeFlow = context.session.activeFlow;

    if (activeFlow === undefined || activeFlow.flowName !== flowName) return;

    this.dependencies.slots.mergeSlots(activeFlow.slots, slots);
    this.dependencies.slots.mergeSlots(context.session.slots, slots);

    if (Object.keys(slots).length > 0) {
      await this.dependencies.eventRecorder.record(context, "slot_updated", { flowName, slots });
    }
  }

  private async startFlow(decision: Extract<AgentDecision, { type: "start_flow" }>, context: RuntimeContext): Promise<string> {
    const flow = await this.getFlowDefinition(context.session.tenantId, decision.flowName);
    const flowVersion = await this.dependencies.tenantRuntime?.getPublishedFlowVersion(context.session.tenantId, decision.flowName);

    if (flow === undefined) return "当前流程配置不存在，请重新开始。";

    await this.dependencies.eventRecorder.record(context, "intent_detected", { intent: decision.intent, confidence: decision.confidence });
    this.dependencies.fsm.startFlow(flow, context.session, flowVersion);
    await this.dependencies.eventRecorder.record(context, "flow_started", { flowName: flow.name, flowVersion, intent: flow.intent });

    const inheritedSlots = this.pickSlotsForFlow(flow, context.session.slots);

    if (Object.keys(inheritedSlots).length > 0) {
      await this.updateSlots(flow.name, inheritedSlots, context);
    }

    if (decision.initialSlots !== undefined && Object.keys(decision.initialSlots).length > 0) {
      await this.updateSlots(flow.name, decision.initialSlots, context);
    }

    const missingSlots = this.getMissingSlots(flow, context.session.activeFlow?.slots ?? {});
    const extractedSlots = await this.extractValidSlots(context.message.message, missingSlots, context.session.activeFlow?.currentState === undefined
      ? undefined
      : flow.states[context.session.activeFlow.currentState]?.slot);

    if (Object.keys(extractedSlots).length > 0) {
      await this.updateSlots(flow.name, extractedSlots, context);
    }

    const flowReply = await this.dependencies.runActiveFlow(flow, context);
    return this.renderMatchingSlotHint(flow, decision.replyHint, flowReply, context);
  }

  private async interruptFlow(decision: Extract<AgentDecision, { type: "interrupt_flow" }>, context: RuntimeContext): Promise<string> {
    const nextFlow = await this.getFlowDefinition(context.session.tenantId, decision.toFlowName);
    const flowVersion = await this.dependencies.tenantRuntime?.getPublishedFlowVersion(context.session.tenantId, decision.toFlowName);

    if (nextFlow === undefined) return "当前流程配置不存在，请重新开始。";

    if (Object.keys(decision.currentFlowSlots).length > 0) {
      await this.updateSlots(decision.fromFlowName, decision.currentFlowSlots, context);
    }

    await this.dependencies.eventRecorder.record(context, "intent_detected", { intent: decision.intent, confidence: decision.confidence });
    await this.dependencies.eventRecorder.record(context, "flow_interrupted", { from: decision.fromFlowName, to: decision.toFlowName });
    this.dependencies.stack.pushFlow(context.session, nextFlow, flowVersion);
    await this.dependencies.eventRecorder.record(context, "flow_started", { flowName: nextFlow.name, flowVersion, intent: nextFlow.intent });

    if (Object.keys(decision.targetFlowSlots).length > 0) {
      await this.updateSlots(nextFlow.name, decision.targetFlowSlots, context);
    }

    const flowReply = await this.dependencies.runActiveFlow(nextFlow, context);
    return this.renderMatchingSlotHint(nextFlow, decision.replyHint, flowReply, context);
  }

  private renderMatchingSlotHint(
    flow: FlowDefinition,
    replyHint: ReplyHint | undefined,
    flowReply: string,
    context: RuntimeContext
  ): string {
    const activeFlow = context.session.activeFlow;
    if (replyHint === undefined || context.temp.toolAttempted === true || activeFlow?.flowName !== flow.name) {
      return flowReply;
    }

    const currentSlot = flow.states[activeFlow.currentState]?.slot;
    if (currentSlot === undefined || !isSafeReplyHint(replyHint, currentSlot) || activeFlow.slots[currentSlot] != null) {
      return flowReply;
    }

    return this.dependencies.responseRenderer.renderReply(replyHint.text, context);
  }

  private async continueFlow(flowName: string, context: RuntimeContext): Promise<string> {
    const flow = await this.getFlowDefinition(context.session.tenantId, flowName, context.session.activeFlow?.flowVersion);

    if (flow === undefined) {
      delete context.session.activeFlow;
      delete context.session.flowStates[flowName];
      return "当前流程配置不存在，请重新开始。";
    }

    return this.dependencies.runActiveFlow(flow, context);
  }

  private async skipSlot(
    decision: Extract<AgentDecision, {type: "skip_slot"}>,
    context: RuntimeContext
  ): Promise<string> {
    const flow = await this.getFlowDefinition(context.session.tenantId, decision.flowName, context.session.activeFlow?.flowVersion);
    const activeFlow = context.session.activeFlow;
    if (flow === undefined || activeFlow?.flowName !== decision.flowName) return "当前流程状态已变化，请重新说明您的需求。";
    const state = flow.states[activeFlow.currentState];
    if (
      state?.slot !== decision.slotName ||
      state.next !== decision.nextState ||
      state.slotPolicy?.canSkip !== true ||
      state.slotPolicy.required !== false
    ) {
      return "这个信息仍是当前流程需要确认的内容，我先不跳过。";
    }

    const skipped = isRecord(context.session.policyState.skippedSlots) ? context.session.policyState.skippedSlots : {};
    context.session.policyState.skippedSlots = skipped;
    skipped[`${decision.flowName}:${decision.slotName}`] = {
      skippedAt: new Date().toISOString(),
      stateName: activeFlow.currentState
    };
    await this.dependencies.eventRecorder.record(context, "state_updated", {
      changes: [{path: `session.policyState.skippedSlots.${decision.flowName}:${decision.slotName}`, source: "message"}]
    });
    this.dependencies.fsm.moveToState(flow, context.session, decision.nextState);
    return this.dependencies.runActiveFlow(flow, context);
  }

  private async resumeFlow(context: RuntimeContext): Promise<string | undefined> {
    const resumedFlowName = this.dependencies.stack.resumePreviousFlow(context.session);
    if (resumedFlowName === undefined) return undefined;
    await this.dependencies.eventRecorder.record(context, "flow_resumed", { flowName: resumedFlowName });
    return undefined;
  }

  private async clearActiveFlow(reason: string, context: RuntimeContext): Promise<void> {
    const activeFlow = context.session.activeFlow;

    if (activeFlow !== undefined) {
      delete context.session.flowStates[activeFlow.flowName];
    }

    delete context.session.activeFlow;
    context.session.flowStack = [];
    await this.dependencies.eventRecorder.record(context, "flow_completed", { reason });
  }

  private async callKnowledge(query: string, fallbackReply: string, context: RuntimeContext): Promise<string> {
    const knowledge = await this.dependencies.knowledge.search(query, context);
    context.temp.knowledgeResults = knowledge;
    return knowledge[0]?.content ?? fallbackReply;
  }

  private getMissingSlots(flow: FlowDefinition, slots: Record<string, unknown>): string[] {
    const missingSlots: string[] = [];

    for (const state of Object.values(flow.states)) {
      if (state.slot !== undefined && (slots[state.slot] === undefined || slots[state.slot] === null)) {
        missingSlots.push(state.slot);
      }
    }

    return missingSlots;
  }

  private pickSlotsForFlow(flow: FlowDefinition, slots: Record<string, unknown>): Record<string, unknown> {
    const flowSlots = new Set(Object.values(flow.states).map((state) => state.slot).filter((slot): slot is string => slot !== undefined));
    const result: Record<string, unknown> = {};

    for (const slot of flowSlots) {
      if (slots[slot] !== undefined && slots[slot] !== null) {
        result[slot] = slots[slot];
      }
    }

    return result;
  }

  private async extractValidSlots(
    text: string,
    requiredSlots: string[],
    currentSlot?: string | undefined
  ): Promise<Record<string, unknown>> {
    if (requiredSlots.length === 0) return {};
    const extracted = await this.dependencies.slots.extractSlots(text, requiredSlots, currentSlot);
    const validation = this.dependencies.slots.validateSlots(extracted);
    return validation.valid ? extracted : {};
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
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
