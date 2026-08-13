import type { AgentDecision, AgentPlan, AgentRuntime } from "../agent/agent-runtime.js";
import { FsmEngine } from "../fsm/fsm-engine.js";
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
import { DefaultToolPolicy, type ToolPolicy } from "../tools/tool-policy.js";
import type { IncomingMessage } from "../types/message.js";
import type { RuntimeReply } from "../types/reply.js";
import { defaultSalesAgentName } from "../agent/customer-chat-provider.js";
import type { ToolReplyDecision } from "./tool-reply-decision.js";
import type { RuntimeContext } from "./runtime-context.js";
import type { TenantRuntimeConfigResolver } from "./tenant-runtime-config.js";
import { actionFromAgentDecision, type ConversationAction } from "./conversation-action.js";
import { StateTracker } from "./state-tracker.js";
import { ContextBuilder } from "./context-builder.js";
import { ResponseRenderer, type DialoguePolicy } from "./response-renderer.js";
import { EventRecorder } from "./event-recorder.js";
import { ActionExecutor } from "./action-executor.js";
import { ToolLoop } from "./tool-loop.js";
import { ReferenceRegistrar } from "../reference/reference-registrar.js";
import { ReferenceResolver } from "../reference/reference-resolver.js";
import type { ReferenceResolution } from "../reference/reference-types.js";
import { InMemoryRuntimeSessionLock, type RuntimeSessionLock } from "./session-lock.js";
import type { ReferenceCandidateSelector } from "../reference/reference-candidate-selector.js";

export { SessionUserMismatchError, TenantNotActiveError } from "./runtime-errors.js";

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
  sessionLock?: RuntimeSessionLock;
  referenceCandidateSelector?: ReferenceCandidateSelector;
};

export class RuntimeService {
  private readonly toolPolicy: ToolPolicy;
  private readonly stateTracker: StateTracker;
  private readonly contextBuilder: ContextBuilder;
  private readonly eventRecorder: EventRecorder;
  private readonly actionExecutor: ActionExecutor;
  private readonly toolLoop: ToolLoop;
  private readonly responseRenderer = new ResponseRenderer({ safeToolFallbackReply: SAFE_TOOL_FALLBACK_REPLY });
  private readonly referenceRegistrar = new ReferenceRegistrar();
  private readonly referenceResolver = new ReferenceResolver();
  private readonly sessionLock: RuntimeSessionLock;

  public constructor(private readonly dependencies: RuntimeServiceDependencies) {
    this.sessionLock = dependencies.sessionLock ?? new InMemoryRuntimeSessionLock();
    this.toolPolicy = dependencies.toolPolicy ?? new DefaultToolPolicy(dependencies.tools);
    this.stateTracker = dependencies.stateTracker ?? new StateTracker({
      slots: dependencies.slots,
      flows: dependencies.flows,
      tenantRuntime: dependencies.tenantRuntime
    });
    this.contextBuilder = new ContextBuilder({
      sessions: dependencies.sessions,
      users: dependencies.users,
      events: dependencies.events,
      flows: dependencies.flows,
      tenantRuntime: dependencies.tenantRuntime
    });
    this.eventRecorder = new EventRecorder({ events: dependencies.events });
    this.toolLoop = new ToolLoop({
      fsm: dependencies.fsm,
      stack: dependencies.stack,
      tools: dependencies.tools,
      toolPolicy: this.toolPolicy,
      stateTracker: this.stateTracker,
      eventRecorder: this.eventRecorder,
      responseRenderer: this.responseRenderer,
      flowResults: dependencies.flowResults,
      recordToolPolicyDecision: (context, toolName, action, usedToolReply, legacyToolReplyUsed, legacyToolReplySource) =>
        this.recordToolPolicyDecision(context, toolName, action, usedToolReply, legacyToolReplyUsed, legacyToolReplySource)
    });
    this.actionExecutor = new ActionExecutor({
      flows: dependencies.flows,
      fsm: dependencies.fsm,
      stack: dependencies.stack,
      slots: dependencies.slots,
      knowledge: dependencies.knowledge,
      eventRecorder: this.eventRecorder,
      responseRenderer: this.responseRenderer,
      tenantRuntime: dependencies.tenantRuntime,
      runActiveFlow: (flow, context) => this.toolLoop.runActiveFlow(flow, context)
    });
  }

  public async handleMessage(message: IncomingMessage): Promise<RuntimeReply> {
    return this.sessionLock.runExclusive({ tenantId: message.tenantId, sessionId: message.sessionId }, () => this.handleMessageLocked(message));
  }

  public async close(): Promise<void> {
    await this.sessionLock.close();
  }

  private async handleMessageLocked(message: IncomingMessage): Promise<RuntimeReply> {
    const context = await this.contextBuilder.build(message);

    if (this.hasPendingHandoff(context)) {
      const supplemental = this.stateTracker.recordHandoffSupplementalFacts(context);
      if (supplemental.changes.length > 0) {
        const reply = "补充信息我已经记录，人工确认时会一并参考；在确认前我不会据此重新报价。";
        await this.eventRecorder.record(context, "message_received", {
          channel: message.channel,
          message: message.message,
          metadata: message.metadata
        });
        await this.eventRecorder.recordStateUpdate(context, supplemental);
        await this.eventRecorder.recordPolicyDecision(context, {
          stage: "before_action",
          primaryDecisionType: "pending_handoff_supplemental_facts",
          action: "handoff_to_human",
          activeFlow: this.activeFlowName(context),
          allowedTools: [],
          supplementalFactKeys: Object.keys((context.session.policyState.handoff as Record<string, unknown>).supplementalFacts as object)
        });
        await this.dependencies.sessions.saveSession(context.session);
        await this.eventRecorder.record(context, "reply_sent", {reply});
        return {reply, state: this.toPublicState(context)};
      }
    }

    if (this.shouldFreezeForPendingHandoff(context)) {
      const reply = "该会话正在等待人工确认，暂不继续自动处理。";
      await this.eventRecorder.record(context, "message_received", {
        channel: message.channel,
        message: message.message,
        metadata: message.metadata
      });
      await this.eventRecorder.recordPolicyDecision(context, {
        stage: "before_action",
        primaryDecisionType: "pending_handoff",
        action: "handoff_to_human",
        activeFlow: this.activeFlowName(context),
        allowedTools: []
      });
      await this.eventRecorder.record(context, "reply_sent", { reply });
      return { reply, state: this.toPublicState(context) };
    }

    if (this.hasPendingHandoff(context) && this.isAllowedGeneralHandoffMessage(context)) {
      const reply = this.replyDuringPendingHandoff(context);
      await this.eventRecorder.record(context, "message_received", {
        channel: message.channel,
        message: message.message,
        metadata: message.metadata
      });
      await this.eventRecorder.recordPolicyDecision(context, {
        stage: "before_action",
        primaryDecisionType: "pending_handoff_general_conversation",
        action: "answer_directly",
        activeFlow: this.activeFlowName(context),
        allowedTools: []
      });
      await this.dependencies.sessions.saveSession(context.session);
      await this.eventRecorder.record(context, "reply_sent", { reply });
      return { reply, state: this.toPublicState(context) };
    }

    await this.eventRecorder.record(context, "message_received", {
      channel: message.channel,
      message: message.message,
      metadata: message.metadata
    });

    const policy = await this.resolveDialoguePolicy(context);
    const stateUpdate = await this.stateTracker.update(context, policy);
    await this.eventRecorder.recordStateUpdate(context, stateUpdate);
    const referenceResolution = await this.resolveReferences(context, stateUpdate.changes
      .filter((change) => change.source === "message" && change.slotName !== undefined)
      .map((change) => change.slotName!));
    if (referenceResolution.status === "ambiguous" || referenceResolution.status === "blocked") {
      this.incrementReferenceMetric(context, referenceResolution.status === "ambiguous" ? "ambiguous" : "blocked");
      if (referenceResolution.reason === "invalid_llm_candidate" || referenceResolution.reason === "invalid_llm_product_scope") {
        this.incrementReferenceMetric(context, "candidateRejected");
      }
      if (referenceResolution.reason === "sensitive_reference") this.incrementReferenceMetric(context, "sensitiveBlocked");
      const reply = referenceResolution.status === "ambiguous"
        ? "我还不能确定您指的是哪一个，请说一下序号、名称或具体特征。"
        : "这项信息当前不能直接复用，请重新提供。";
      await this.eventRecorder.recordPolicyDecision(context, {
        stage: "before_action",
        primaryDecisionType: `reference_${referenceResolution.status}`,
        action: "answer_directly",
        activeFlow: this.activeFlowName(context),
        allowedTools: []
      });
      await this.dependencies.sessions.saveSession(context.session);
      await this.eventRecorder.record(context, "reply_sent", { reply });
      return { reply, state: this.toPublicState(context) };
    }
    if (referenceResolution.productRequest !== undefined && referenceResolution.productRequest.requestedFields.length > 0) {
      const closure = await this.toolLoop.requeryResolvedProduct(referenceResolution.productRequest, context);
      if (closure.status !== "verified") {
        const reply = closure.reply ?? SAFE_TOOL_FALLBACK_REPLY;
        await this.dependencies.sessions.saveSession(context.session);
        await this.eventRecorder.record(context, "reply_sent", { reply });
        return { reply, state: this.toPublicState(context) };
      }
    }
    const collectedLastName = stateUpdate.collectedLastName;

    if (stateUpdate.customerLastNameCollected && stateUpdate.onlyCustomerLastName && collectedLastName !== undefined) {
      await this.eventRecorder.recordPolicyDecision(context, {
        stage: "before_action",
        primaryDecisionType: "collect_customer_last_name",
        action: "answer_directly",
        activeFlow: this.activeFlowName(context),
        allowedTools: await this.allowedToolsForContext(context)
      });
      await this.dependencies.sessions.saveSession(context.session);
      const reply = `${collectedLastName}${policy.customerTitleSuffix}，后面我就这样称呼您。`;
      await this.eventRecorder.record(context, "reply_sent", { reply });

      return {
        reply,
        state: this.toPublicState(context)
      };
    }

    if (this.isIdentityQuestion(message.message)) {
      const reply = this.responseRenderer.renderTemplate(policy.identityReplyTemplate, { agentName: policy.agentName });
      await this.eventRecorder.recordPolicyDecision(context, {
        stage: "before_action",
        primaryDecisionType: "identity_question",
        action: "answer_directly",
        activeFlow: this.activeFlowName(context),
        allowedTools: await this.allowedToolsForContext(context)
      });
      await this.dependencies.sessions.saveSession(context.session);
      await this.eventRecorder.record(context, "reply_sent", { reply });

      return {
        reply,
        state: this.toPublicState(context)
      };
    }

    const plan = await this.dependencies.agent.decide(context);
    await this.recordPlanPolicyDecision(context, plan);
    if (plan.policy !== undefined) {
      await this.eventRecorder.recordStateUpdate(context, this.stateTracker.applyPolicyDecision(context, plan.policy));
    }
    let reply = await this.actionExecutor.executePlan(plan, context);
    reply = this.responseRenderer.applyCustomerLastNamePrompt(reply, context, policy, collectedLastName);
    const botStateUpdate = this.stateTracker.recordBotReply(context, reply, plan.policy?.action ?? actionFromAgentDecision(plan.decisions.at(-1)));
    await this.eventRecorder.recordStateUpdate(context, botStateUpdate);
    await this.dependencies.sessions.saveSession(context.session);
    await this.eventRecorder.record(context, "reply_sent", { reply });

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

  private shouldFreezeForPendingHandoff(context: RuntimeContext): boolean {
    if (!this.hasPendingHandoff(context)) return false;
    if (this.isAllowedGeneralHandoffMessage(context)) return false;
    return true;
  }

  private isAllowedGeneralHandoffMessage(context: RuntimeContext): boolean {
    const signals = context.temp.userSignal?.signals ?? [];
    if (signals.length === 0) return false;
    const commercialSignals = new Set(["price_objection", "budget_probe", "competitor_compare", "purchase_intent", "low_intent_bargaining", "trust_question"]);
    if (signals.some((signal) => commercialSignals.has(signal))) return false;
    return signals.some((signal) => signal === "smalltalk" || signal === "side_question");
  }

  private replyDuringPendingHandoff(context: RuntimeContext): string {
    const signals = context.temp.userSignal?.signals ?? [];
    if (signals.includes("side_question")) {
      return "我在的，这个商业结论还在等人工确认；非价格和承诺类问题我可以先帮您记录或说明。";
    }
    return "您好，我在的。前面那项还在等人工确认，我先不追加新的商业承诺。";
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

  private isIdentityQuestion(text: string): boolean {
    const normalized = text.replace(/[\s，。！？!?、,.]/g, "");
    return /^(你是谁|你是什么|你是机器人吗|你是人工吗|你是什么客服|你叫什么|怎么称呼你)$/.test(normalized);
  }

  private async recordPlanPolicyDecision(context: RuntimeContext, plan: AgentPlan): Promise<void> {
    const primaryDecision = plan.decisions[0];
    const policy = plan.policy;

    await this.eventRecorder.recordPolicyDecision(context, {
      stage: "before_action",
      primaryDecisionType: primaryDecision?.type ?? "none",
      action: policy?.action ?? actionFromAgentDecision(primaryDecision),
      activeFlow: this.activeFlowName(context),
      allowedTools: await this.allowedToolsForDecision(context, primaryDecision),
      requestedTools: this.policyRequestedTools(policy),
      declaredAllowedTools: this.policyRequestedTools(policy),
      primarySkill: policy?.primarySkill ?? null,
      supportingSkills: policy?.supportingSkills ?? [],
      constraints: policy?.constraints ?? [],
      reasonCodes: policy?.reasonCodes ?? [],
      statePatchKeys: this.statePatchKeys(policy),
      responseStrategy: this.responseStrategySummary(policy)
    });
  }

  private policyRequestedTools(policy: AgentPlan["policy"]): string[] {
    return policy?.requestedTools ?? policy?.allowedTools ?? [];
  }

  private statePatchKeys(policy: AgentPlan["policy"]): string[] {
    return policy?.statePatch === undefined ? [] : Object.keys(policy.statePatch).sort();
  }

  private responseStrategySummary(policy: AgentPlan["policy"]): Record<string, unknown> | null {
    const strategy = policy?.responseStrategy;
    if (strategy === undefined) return null;
    return {
      tone: strategy.tone,
      maxSentences: strategy.maxSentences,
      maxQuestions: strategy.maxQuestions,
      avoidPhrases: strategy.avoidPhrases
    };
  }

  private async recordToolPolicyDecision(
    context: RuntimeContext,
    toolName: string,
    action: ConversationAction,
    usedToolReply: boolean,
    legacyToolReplyUsed: boolean,
    legacyToolReplySource?: ToolReplyDecision["legacyToolReplySource"]
  ): Promise<void> {
    await this.eventRecorder.recordPolicyDecision(context, {
      stage: "after_tool",
      action,
      toolName,
      usedToolReply,
      legacyToolReplyUsed,
      ...(legacyToolReplySource === undefined ? {} : { legacyToolReplySource }),
      activeFlow: this.activeFlowName(context),
      allowedTools: await this.allowedToolsForContext(context)
    });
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

  private toPublicState(context: RuntimeContext): Record<string, unknown> {
    const publicSlots = redactSlots(context.session.slots);
    const publicFlowSlots = context.session.activeFlow === undefined ? undefined : redactSlots(context.session.activeFlow.slots);
    return {
      sessionId: context.session.id,
      tenantId: context.session.tenantId,
      activeFlow: context.session.activeFlow === undefined ? null : {
        flowName: context.session.activeFlow.flowName,
        flowVersion: context.session.activeFlow.flowVersion,
        currentState: context.session.activeFlow.currentState,
        slots: publicFlowSlots
      },
      flowStack: context.session.flowStack.map((snapshot) => ({
        flowName: snapshot.flowName,
        flowVersion: snapshot.flowVersion,
        currentState: snapshot.currentState
      })),
      slots: publicSlots,
      referenceState: {
        version: context.session.referenceState.version,
        sequence: context.session.referenceState.sequence,
        entities: context.session.referenceState.entities.map((entity) => ({
          id: entity.id,
          kind: entity.kind,
          display: entity.sensitivity === "high" ? "已记录的信息" : entity.display,
          sensitivity: entity.sensitivity,
          lastMentionedAt: entity.lastMentionedAt
        })),
        presentationBatches: context.session.referenceState.presentationBatches,
        focus: context.session.referenceState.focus
      },
      toolResults: redactToolResults(context.temp.toolResults)
    };
  }

  private async resolveReferences(context: RuntimeContext, changedSlotNames: string[]): Promise<ReferenceResolution> {
    const targetSlot = await this.currentReferenceTargetSlot(context);
    if (targetSlot === undefined) delete context.temp.referenceTargetSlot;
    else context.temp.referenceTargetSlot = targetSlot;
    const registered = this.referenceRegistrar.registerSlots(context, changedSlotNames);
    for (const entity of registered) {
      this.incrementReferenceMetric(context, "registered");
      await this.eventRecorder.record(context, "reference_registered", { entityId: entity.id, kind: entity.kind, source: entity.source.origin });
    }
    let resolution = this.referenceResolver.resolve(context);
    if (resolution.status === "unresolved" && this.dependencies.referenceCandidateSelector !== undefined) {
      resolution = await this.resolveWithCandidateSelector(context, resolution);
    }
    if (resolution.status === "resolved" && resolution.entity !== undefined && resolution.slotName !== undefined) {
      const value = resolution.entity.stableKey;
      if (value === undefined) return { status: "unresolved" };
      if (resolution.productRequest === undefined || resolution.productRequest.requestedFields.length === 0) {
        context.session.slots[resolution.slotName] = value;
        if (context.session.activeFlow !== undefined) context.session.activeFlow.slots[resolution.slotName] = value;
      }
      await this.eventRecorder.record(context, "reference_resolved", {
        entityId: resolution.entity.id,
        kind: resolution.entity.kind,
        slotName: resolution.slotName
      });
      this.incrementReferenceMetric(context, "resolved");
      return resolution;
    }
    if (resolution.status === "ambiguous" || resolution.status === "blocked") {
      await this.eventRecorder.record(context, resolution.status === "ambiguous" ? "reference_ambiguous" : "reference_blocked", {
        reason: resolution.reason
      });
    }
    return resolution;
  }

  private async currentReferenceTargetSlot(context: RuntimeContext): Promise<string | undefined> {
    const activeFlow = context.session.activeFlow;
    if (activeFlow === undefined) return undefined;
    const flow = await this.getFlowDefinition(context.session.tenantId, activeFlow.flowName, activeFlow.flowVersion);
    return flow?.states[activeFlow.currentState]?.slot;
  }

  private async resolveWithCandidateSelector(
    context: RuntimeContext,
    fallback: ReferenceResolution
  ): Promise<ReferenceResolution> {
    if (!/(这款|这个|那个|它|前面|刚才|上一个)/.test(context.message.message)) return fallback;
    const candidates = context.session.referenceState.entities.filter((entity) => entity.sensitivity === "low").slice(-5);
    const selection = await this.dependencies.referenceCandidateSelector!.select(context.message.message, candidates);
    if (selection === undefined || selection.confidence < 0.8) return fallback;
    const entity = candidates.find((candidate) => candidate.id === selection.entityId);
    if (entity === undefined) return { status: "blocked", reason: "invalid_llm_candidate" };
    if (entity.kind === "product" && !this.isValidProductCandidate(context, entity.id)) {
      return { status: "blocked", reason: "invalid_llm_product_scope" };
    }
    const slotName = slotForReferenceKind(entity.kind);
    return slotName === undefined ? fallback : { status: "resolved", entity, slotName };
  }

  private isValidProductCandidate(context: RuntimeContext, entityId: string): boolean {
    if (context.session.referenceState.focus?.entityId === entityId) return true;
    return context.session.referenceState.presentationBatches.some((batch) => batch.entityIds.includes(entityId));
  }

  private incrementReferenceMetric(
    context: RuntimeContext,
    key: "registered" | "resolved" | "ambiguous" | "blocked" | "candidateRejected" | "sensitiveBlocked"
  ): void {
    const current = typeof context.session.metadata.referenceMetrics === "object" && context.session.metadata.referenceMetrics !== null
      ? context.session.metadata.referenceMetrics as Record<string, unknown>
      : {};
    const value = typeof current[key] === "number" ? current[key] as number : 0;
    context.session.metadata.referenceMetrics = { ...current, [key]: value + 1 };
  }
}

function redactSlots(slots: Record<string, unknown>): Record<string, unknown> {
  const sensitive = new Set(["service_address", "contact_info", "email", "phone", "orderId"]);
  return Object.fromEntries(Object.entries(slots).map(([key, value]) => [key, sensitive.has(key) ? "已记录的信息" : value]));
}

function redactToolResults(results: Record<string, unknown>): Record<string, unknown> {
  const sensitiveKeys = new Set(["service_address", "contact_info", "email", "phone", "orderId", "authorization", "headers"]);
  return Object.fromEntries(Object.entries(results).map(([toolName, result]) => [toolName, redactValue(result, sensitiveKeys)]));
}

function redactValue(value: unknown, sensitiveKeys: Set<string>): unknown {
  if (Array.isArray(value)) return value.map((item) => redactValue(item, sensitiveKeys));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sensitiveKeys.has(key) ? "已记录的信息" : redactValue(item, sensitiveKeys)]));
}

function slotForReferenceKind(kind: string): string | undefined {
  return { product: "product_id", service: "service_need", time: "expected_visit_time" }[kind];
}

function stringSetting(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}
