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
import { DefaultToolPolicy, type ToolPermissionDecision, type ToolPolicy } from "../tools/tool-policy.js";
import type { ConversationEventType } from "../types/events.js";
import type { IncomingMessage } from "../types/message.js";
import type { RuntimeReply } from "../types/reply.js";
import { defaultSalesAgentName } from "../agent/customer-chat-provider.js";
import {
  resolveCommercialEvidence,
  type CommercialClaim,
  type CommercialEvidence,
  type CommercialResolution
} from "../policy/evidence/commercial-evidence.js";
import { createRuntimeContext, createSessionState, type RuntimeContext } from "./runtime-context.js";
import type { TenantRuntimeConfigResolver } from "./tenant-runtime-config.js";
import { actionFromAgentDecision, type ConversationAction } from "./conversation-action.js";
import { StateTracker, type StateToolResultUpdate, type StateUpdateResult } from "./state-tracker.js";

const SAFE_TOOL_FALLBACK_REPLY = "这个操作暂时无法处理，我先记录下来，稍后让同事帮您确认。";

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
  toolPolicy?: ToolPolicy;
  stateTracker?: StateTracker;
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
  private readonly toolPolicy: ToolPolicy;
  private readonly stateTracker: StateTracker;

  public constructor(private readonly dependencies: RuntimeServiceDependencies) {
    this.toolPolicy = dependencies.toolPolicy ?? new DefaultToolPolicy(dependencies.tools);
    this.stateTracker = dependencies.stateTracker ?? new StateTracker({
      slots: dependencies.slots,
      flows: dependencies.flows,
      tenantRuntime: dependencies.tenantRuntime
    });
  }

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

    if (this.hasPendingHandoff(context)) {
      const reply = "该会话正在等待人工确认，暂不继续自动处理。";
      await this.record(context, "message_received", {
        channel: message.channel,
        message: message.message,
        metadata: message.metadata
      });
      await this.recordPolicyDecision(context, {
        stage: "before_action",
        primaryDecisionType: "pending_handoff",
        action: "handoff_to_human",
        activeFlow: this.activeFlowName(context),
        allowedTools: []
      });
      await this.record(context, "reply_sent", { reply });
      return { reply, state: this.toPublicState(context) };
    }

    await this.record(context, "message_received", {
      channel: message.channel,
      message: message.message,
      metadata: message.metadata
    });

    const policy = await this.resolveDialoguePolicy(context);
    const stateUpdate = await this.stateTracker.update(context, policy);
    await this.recordStateUpdate(context, stateUpdate);
    const collectedLastName = stateUpdate.collectedLastName;

    if (stateUpdate.customerLastNameCollected && stateUpdate.onlyCustomerLastName && collectedLastName !== undefined) {
      await this.recordPolicyDecision(context, {
        stage: "before_action",
        primaryDecisionType: "collect_customer_last_name",
        action: "answer_directly",
        activeFlow: this.activeFlowName(context),
        allowedTools: await this.allowedToolsForContext(context)
      });
      await this.dependencies.sessions.saveSession(context.session);
      const reply = `${collectedLastName}${policy.customerTitleSuffix}，后面我就这样称呼您。`;
      await this.record(context, "reply_sent", { reply });

      return {
        reply,
        state: this.toPublicState(context)
      };
    }

    if (this.isIdentityQuestion(message.message)) {
      const reply = this.renderTemplate(policy.identityReplyTemplate, { agentName: policy.agentName });
      await this.recordPolicyDecision(context, {
        stage: "before_action",
        primaryDecisionType: "identity_question",
        action: "answer_directly",
        activeFlow: this.activeFlowName(context),
        allowedTools: await this.allowedToolsForContext(context)
      });
      await this.dependencies.sessions.saveSession(context.session);
      await this.record(context, "reply_sent", { reply });

      return {
        reply,
        state: this.toPublicState(context)
      };
    }

    const plan = await this.dependencies.agent.decide(context);
    await this.recordPlanPolicyDecision(context, plan);
    if (plan.policy !== undefined) {
      await this.recordStateUpdate(context, this.stateTracker.applyPolicyDecision(context, plan.policy));
    }
    let reply = await this.executePlan(plan, context);
    reply = this.applyCustomerLastNamePrompt(reply, context, policy, collectedLastName);
    await this.dependencies.sessions.saveSession(context.session);
    await this.record(context, "reply_sent", { reply });

    return {
      reply,
      state: this.toPublicState(context)
    };
  }

  private hasPendingHandoff(context: RuntimeContext): boolean {
    const handoff = context.session.policyState.handoff;
    return typeof handoff === "object" && handoff !== null && !Array.isArray(handoff) &&
      (handoff as Record<string, unknown>).status === "pending";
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

    const flowReply = await this.runActiveFlow(flow, context);
    return decision.replyHint === undefined || context.temp.commercialAttempted === true
      ? flowReply
      : this.renderReply(decision.replyHint, context);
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

    const flowReply = await this.runActiveFlow(nextFlow, context);
    return decision.replyHint === undefined || context.temp.commercialAttempted === true
      ? flowReply
      : this.renderReply(decision.replyHint, context);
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
    if (result.policy?.commercialClaim !== undefined) context.temp.commercialAttempted = true;
    const input = this.resolveToolInput(result.input, context);
    const allowedTools = result.policy?.allowedTools ?? [result.toolName];
    const permission = allowedTools.includes(result.toolName)
      ? await this.resolveToolPermission(result.toolName, input, context)
      : {
          allowed: false as const,
          reason: "tool_policy_error" as const,
          code: "flow_tool_not_allowed",
          message: "当前 Flow 状态未授权该工具。"
        };

    if (!permission.allowed) {
      await this.record(context, "tool_denied", {
        toolName: result.toolName,
        reason: permission.reason,
        code: permission.code,
        message: permission.message,
        inputKeys: Object.keys(input)
      });
      await this.recordToolPolicyDecision(context, result.toolName, "safe_fallback", false, false);
      await this.stopToolFlow(flow, context, "tool_denied");
      return SAFE_TOOL_FALLBACK_REPLY;
    }

    await this.record(context, "tool_called", { toolName: result.toolName, input, permission: permission.reason });

    let toolResult: unknown;

    try {
      toolResult = await this.dependencies.tools.execute(result.toolName, input, context);
    } catch (error) {
      const failureResult = this.createToolFailureResult(error);
      await this.recordStateUpdate(context, this.stateTracker.applyToolResults(context, result.toolName, failureResult));
      await this.record(context, "tool_failed", { toolName: result.toolName, ...failureResult });
      await this.recordToolPolicyDecision(context, result.toolName, "safe_fallback", false, false);
      await this.stopToolFlow(flow, context, "tool_failed");
      return SAFE_TOOL_FALLBACK_REPLY;
    }

    if (this.isToolFailureResult(toolResult)) {
      const failureResult = this.sanitizeToolFailureResult(toolResult);
      await this.recordStateUpdate(context, this.stateTracker.applyToolResults(context, result.toolName, failureResult));
      await this.record(context, "tool_failed", { toolName: result.toolName, ...failureResult });
      await this.recordToolPolicyDecision(context, result.toolName, "safe_fallback", false, false);
      await this.stopToolFlow(flow, context, "tool_failed");
      return SAFE_TOOL_FALLBACK_REPLY;
    }

    await this.record(context, "tool_completed", { toolName: result.toolName, result: toolResult });
    await this.recordStateUpdate(context, this.stateTracker.applyToolResults(context, result.toolName, toolResult));
    const replyDecision = result.policy?.commercialClaim === undefined
      ? this.checkToolResultForReply(toolResult)
      : await this.checkCommercialToolResultForReply(result.policy.commercialClaim, result.policy.subjectKeySlot, context);
    await this.recordToolPolicyDecision(
      context,
      result.toolName,
      replyDecision.action,
      replyDecision.usedToolReply,
      replyDecision.legacyToolReplyUsed
    );

    if (replyDecision.action !== "handoff_to_human") {
      if (result.nextState !== undefined) {
        this.dependencies.fsm.moveToState(flow, context.session, result.nextState);
      } else {
        this.dependencies.fsm.complete(flow, context.session);
      }
    }

    return replyDecision.reply;
  }

  private extractToolReply(result: unknown): string | undefined {
    if (typeof result !== "object" || result === null) {
      return undefined;
    }

    const reply = (result as Record<string, unknown>).reply;
    return typeof reply === "string" && reply.trim().length > 0 ? reply.trim() : undefined;
  }

  private async resolveToolPermission(
    toolName: string,
    input: Record<string, unknown>,
    context: RuntimeContext
  ): Promise<ToolPermissionDecision> {
    try {
      return await this.toolPolicy.canExecute(toolName, input, context);
    } catch (error) {
      return {
        allowed: false,
        reason: "tool_policy_error",
        code: "tool_policy_error",
        message: this.safeErrorMessage(error)
      };
    }
  }

  private async checkCommercialToolResultForReply(
    claim: CommercialClaim,
    subjectKeySlot: string | undefined,
    context: RuntimeContext
  ): Promise<ToolReplyDecision> {
    const subjectKey = subjectKeySlot === undefined
      ? undefined
      : this.stringSlotValue(context, subjectKeySlot);

    if (subjectKey === undefined) {
      return {
        action: "safe_fallback",
        reply: "当前缺少报价对象信息，我不能直接给出价格结论。",
        usedToolReply: false,
        legacyToolReplyUsed: false
      };
    }

    const resolution = resolveCommercialEvidence(context.temp.commercialEvidence, {
      tenantId: context.session.tenantId,
      claim,
      subjectKey
    });
    context.temp.commercialResolution = resolution;
    if (resolution.outcome === "handoff_to_human") {
      const handoff = this.stateTracker.markPendingHandoff(
        context,
        resolution.reasonCodes[0] ?? "commercial_evidence_conflict",
        "tool"
      );
      await this.recordStateUpdate(context, handoff);
    }
    return this.renderCommercialResolution(resolution);
  }

  private renderCommercialResolution(resolution: CommercialResolution): ToolReplyDecision {
    switch (resolution.outcome) {
      case "answer_known_fact": {
        const evidence = resolution.evidence[0];
        if (evidence === undefined) return this.commercialSafeFallback();
        return {
          action: evidence.claim === "discount_offer" ? "confirm_discount_offer" : "answer_directly",
          reply: this.renderCommercialEvidence(evidence),
          usedToolReply: false,
          legacyToolReplyUsed: false
        };
      }
      case "handoff_to_human":
        return {
          action: "handoff_to_human",
          reply: "当前商业信息存在冲突，需要人工确认，我已记录为待处理。",
          usedToolReply: false,
          legacyToolReplyUsed: false
        };
      case "safe_fallback":
        return this.commercialSafeFallback();
    }
  }

  private renderCommercialEvidence(evidence: CommercialEvidence): string {
    const value = evidence.value;
    if (value?.text !== undefined) return value.text;
    if (value?.amount !== undefined && value.currency !== undefined) {
      return `当前确认结果为 ${value.amount} ${value.currency}。`;
    }
    return "当前商业信息已确认，但缺少可安全展示的值。";
  }

  private commercialSafeFallback(): ToolReplyDecision {
    return {
      action: "safe_fallback",
      reply: "当前没有可验证的商业信息，我不能直接给出价格或优惠结论。",
      usedToolReply: false,
      legacyToolReplyUsed: false
    };
  }

  private stringSlotValue(context: RuntimeContext, slotName: string): string | undefined {
    const value = context.session.activeFlow?.slots[slotName] ?? context.session.slots[slotName];
    if (typeof value !== "string" && typeof value !== "number") return undefined;
    const result = String(value).trim();
    return result.length > 0 ? result : undefined;
  }

  private checkToolResultForReply(result: unknown): ToolReplyDecision {
    const reply = this.extractToolReply(result);

    if (reply === undefined) {
      return { action: "continue_flow", usedToolReply: false, legacyToolReplyUsed: false };
    }

    if (this.isUnsafeToolReply(reply)) {
      return {
        action: "safe_fallback",
        reply: SAFE_TOOL_FALLBACK_REPLY,
        usedToolReply: false,
        legacyToolReplyUsed: false
      };
    }

    return {
      action: "answer_directly",
      reply,
      usedToolReply: true,
      legacyToolReplyUsed: true
    };
  }

  private isToolFailureResult(result: unknown): boolean {
    if (typeof result !== "object" || result === null || Array.isArray(result)) return false;
    const record = result as Record<string, unknown>;
    return record.success === false || typeof record.error === "string" && record.success !== true;
  }

  private createToolFailureResult(error: unknown): SanitizedToolFailureResult {
    return {
      success: false,
      error: "tool_execution_error",
      message: this.safeErrorMessage(error)
    };
  }

  private sanitizeToolFailureResult(result: unknown): SanitizedToolFailureResult {
    const record = typeof result === "object" && result !== null && !Array.isArray(result)
      ? result as Record<string, unknown>
      : {};
    const error = typeof record.error === "string" && /^[a-z0-9_:-]{1,80}$/i.test(record.error)
      ? record.error
      : "tool_failed";
    const message = typeof record.message === "string"
      ? this.safeErrorMessage(record.message)
      : "工具执行失败，已使用安全降级回复。";
    const sanitized: SanitizedToolFailureResult = { success: false, error, message };

    if (typeof record.status === "number") {
      sanitized.status = record.status;
    }

    return sanitized;
  }

  private isUnsafeToolReply(reply: string): boolean {
    return /(?:^|\n)\s*(?:Error|TypeError|ReferenceError|SyntaxError):/i.test(reply) ||
      /\b(?:Authorization|Bearer|Traceback|ECONN|ETIMEDOUT|stack|http_tool_)\b/i.test(reply) ||
      /\bat\s+[A-Za-z0-9_$]+\s*\(/.test(reply);
  }

  private safeErrorMessage(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error);
    return raw
      .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer [redacted]")
      .replace(/Authorization\s*[:=]\s*[^\s,;]+/gi, "Authorization: [redacted]")
      .slice(0, 160);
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

  private async stopToolFlow(flow: FlowDefinition, context: RuntimeContext, reason: "tool_denied" | "tool_failed"): Promise<void> {
    this.dependencies.fsm.complete(flow, context.session);
    await this.record(context, "flow_completed", { flowName: flow.name, reason });

    const resumedFlow = this.dependencies.stack.resumePreviousFlow(context.session);

    if (resumedFlow !== undefined) {
      await this.record(context, "flow_resumed", { flowName: resumedFlow });
    }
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

  private async resolveDialoguePolicy(context: RuntimeContext): Promise<DialoguePolicy> {
    const settings = context.tenant.settings;
    const agentConfig = await this.dependencies.tenantRuntime?.resolveAgentConfig(context);
    const agentName = agentConfig?.defaultAgentName ?? defaultSalesAgentName;

    return {
      agentName,
      identityReplyTemplate: stringSetting(settings.identityReplyTemplate, "我是{{agentName}}"),
      askCustomerLastNamePrompt: stringSetting(settings.askCustomerLastNamePrompt, "顺便问下老板贵姓？"),
      customerTitleSuffix: stringSetting(settings.customerTitleSuffix, "总"),
      collectCustomerLastName: booleanSetting(settings.collectCustomerLastName, false)
    };
  }

  private applyCustomerLastNamePrompt(
    reply: string,
    context: RuntimeContext,
    policy: DialoguePolicy,
    collectedLastName: string | undefined
  ): string {
    if (!policy.collectCustomerLastName) return reply;
    if (context.session.slots.customer_last_name !== undefined) return reply;
    if (collectedLastName !== undefined) return reply;
    if (policy.askCustomerLastNamePrompt.length === 0) return reply;
    if ((reply.match(/[？?]/g) ?? []).length >= 1) return reply;
    if (context.session.metadata.customerLastNamePromptAsked === true) return reply;
    context.session.metadata.customerLastNamePromptAsked = true;
    return `${reply}\n\n${policy.askCustomerLastNamePrompt}`;
  }

  private isIdentityQuestion(text: string): boolean {
    const normalized = text.replace(/[\s，。！？!?、,.]/g, "");
    return /^(你是谁|你是什么|你是机器人吗|你是人工吗|你是什么客服|你叫什么|怎么称呼你)$/.test(normalized);
  }

  private renderTemplate(template: string, values: Record<string, string>): string {
    return template.replace(/{{\s*([A-Za-z0-9_]+)\s*}}/g, (_match, key: string) => values[key] ?? "");
  }

  private async recordStateTransition(context: RuntimeContext, flow: FlowDefinition, result: FsmAdvanceResult): Promise<void> {
    await this.record(context, "state_transition", {
      flowName: flow.name,
      flowVersion: context.session.activeFlow?.flowVersion,
      stateName: result.stateName,
      resultType: result.type
    });
  }

  private async recordStateUpdate(context: RuntimeContext, update: StateUpdateResult | StateToolResultUpdate): Promise<void> {
    for (const slotUpdate of update.slotUpdates) {
      await this.record(context, "slot_updated", slotUpdate);
    }

    if (update.changes.length > 0) {
      await this.record(context, "state_updated", { changes: update.changes });
    }
  }

  private async recordPlanPolicyDecision(context: RuntimeContext, plan: AgentPlan): Promise<void> {
    const primaryDecision = plan.decisions[0];
    const policy = plan.policy;

    await this.recordPolicyDecision(context, {
      stage: "before_action",
      primaryDecisionType: primaryDecision?.type ?? "none",
      action: policy?.action ?? actionFromAgentDecision(primaryDecision),
      activeFlow: this.activeFlowName(context),
      allowedTools: await this.allowedToolsForDecision(context, primaryDecision),
      declaredAllowedTools: policy?.allowedTools ?? [],
      primarySkill: policy?.primarySkill ?? null,
      supportingSkills: policy?.supportingSkills ?? [],
      constraints: policy?.constraints ?? [],
      reasonCodes: policy?.reasonCodes ?? []
    });
  }

  private async recordToolPolicyDecision(
    context: RuntimeContext,
    toolName: string,
    action: ConversationAction,
    usedToolReply: boolean,
    legacyToolReplyUsed: boolean
  ): Promise<void> {
    await this.recordPolicyDecision(context, {
      stage: "after_tool",
      action,
      toolName,
      usedToolReply,
      legacyToolReplyUsed,
      activeFlow: this.activeFlowName(context),
      allowedTools: await this.allowedToolsForContext(context)
    });
  }

  private async recordPolicyDecision(context: RuntimeContext, payload: Record<string, unknown>): Promise<void> {
    await this.record(context, "policy_decided", payload);
  }

  private activeFlowName(context: RuntimeContext): string | null {
    return context.session.activeFlow?.flowName ?? null;
  }

  private async allowedToolsForDecision(context: RuntimeContext, decision: AgentDecision | undefined): Promise<string[]> {
    if (decision?.type === "start_flow") {
      return this.allowedToolsForFlow(context, decision.flowName);
    }

    if (decision?.type === "interrupt_flow") {
      return this.allowedToolsForFlow(context, decision.toFlowName);
    }

    return this.allowedToolsForContext(context);
  }

  private async allowedToolsForContext(context: RuntimeContext): Promise<string[]> {
    const activeFlow = context.session.activeFlow;

    if (activeFlow === undefined) {
      return [];
    }

    return this.allowedToolsForFlow(context, activeFlow.flowName, activeFlow.flowVersion);
  }

  private async allowedToolsForFlow(
    context: RuntimeContext,
    flowName: string,
    flowVersion?: number | undefined
  ): Promise<string[]> {
    const flow = await this.getFlowDefinition(context.session.tenantId, flowName, flowVersion);

    if (flow === undefined) {
      return [];
    }

    return Array.from(new Set(Object.values(flow.states).map((state) => state.tool?.name).filter(isString)));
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

type DialoguePolicy = {
  agentName: string;
  identityReplyTemplate: string;
  askCustomerLastNamePrompt: string;
  customerTitleSuffix: string;
  collectCustomerLastName: boolean;
};

type ToolReplyDecision = {
  action: ConversationAction;
  reply?: string | undefined;
  usedToolReply: boolean;
  legacyToolReplyUsed: boolean;
};

type SanitizedToolFailureResult = {
  success: false;
  error: string;
  message: string;
  status?: number | undefined;
};

function stringSetting(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
