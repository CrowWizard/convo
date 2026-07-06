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
import { defaultSalesAgentName } from "../agent/customer-chat-provider.js";
import { createRuntimeContext, createSessionState, type RuntimeContext } from "./runtime-context.js";
import type { TenantRuntimeConfigResolver } from "./tenant-runtime-config.js";

const SERVICE_CONTEXT_SLOTS = [
  "service_need",
  "service_address",
  "place_type",
  "area_size",
  "expected_visit_time",
  "contact_info"
];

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

    await this.record(context, "message_received", {
      channel: message.channel,
      message: message.message,
      metadata: message.metadata
    });

    const policy = await this.resolveDialoguePolicy(context);
    const collectedLastName = this.extractCustomerLastName(message.message);

    if (policy.collectCustomerLastName && collectedLastName !== undefined && context.session.slots.customer_last_name === undefined) {
      context.session.slots.customer_last_name = collectedLastName;
      await this.record(context, "slot_updated", { flowName: null, slots: { customer_last_name: collectedLastName } });

      if (this.isOnlyCustomerLastName(message.message, collectedLastName)) {
        await this.dependencies.sessions.saveSession(context.session);
        const reply = `${collectedLastName}${policy.customerTitleSuffix}，后面我就这样称呼您。`;
        await this.record(context, "reply_sent", { reply });

        return {
          reply,
          state: this.toPublicState(context)
        };
      }
    }

    await this.extractMessageContextSlots(context);

    if (this.isIdentityQuestion(message.message)) {
      const reply = this.renderTemplate(policy.identityReplyTemplate, { agentName: policy.agentName });
      await this.dependencies.sessions.saveSession(context.session);
      await this.record(context, "reply_sent", { reply });

      return {
        reply,
        state: this.toPublicState(context)
      };
    }

    const plan = await this.dependencies.agent.decide(context);
    let reply = await this.executePlan(plan, context);
    reply = this.applyCustomerLastNamePrompt(reply, context, policy, collectedLastName);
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

  private async extractMessageContextSlots(context: RuntimeContext): Promise<void> {
    const currentSlot = await this.getCurrentActiveSlot(context);
    const extracted = await this.extractValidSlots(context.message.message, SERVICE_CONTEXT_SLOTS, currentSlot);

    if (Object.keys(extracted).length === 0) return;

    const activeFlow = context.session.activeFlow;

    if (activeFlow !== undefined) {
      await this.updateSlots(activeFlow.flowName, extracted, context);
      return;
    }

    this.dependencies.slots.mergeSlots(context.session.slots, extracted);
    await this.record(context, "slot_updated", { flowName: null, slots: extracted });
  }

  private async getCurrentActiveSlot(context: RuntimeContext): Promise<string | undefined> {
    const activeFlow = context.session.activeFlow;
    if (activeFlow === undefined) return undefined;
    const flow = await this.getFlowDefinition(context.session.tenantId, activeFlow.flowName, activeFlow.flowVersion);
    return flow?.states[activeFlow.currentState]?.slot;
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
    const reply = decision.replyHint === undefined ? flowReply : this.renderReply(decision.replyHint, context);
    return this.applySecondaryIntentReply(reply, decision, context);
  }

  private applySecondaryIntentReply(
    reply: string,
    decision: Extract<AgentDecision, { type: "start_flow" }>,
    context: RuntimeContext
  ): string {
    const secondaryIntents = decision.secondaryIntents ?? [];

    if (decision.intent !== "service_price_inquiry") return reply;
    if (!secondaryIntents.some((intent) => intent === "service_inquiry" || intent === "service_request")) return reply;
    if (/可以.{0,8}上门|上门.{0,8}可以/.test(reply)) return reply;
    if (/上门/.test(reply) && /(面积|收费|费用|价格|报价)/.test(reply)) return reply;

    const serviceNeed = this.stringSlot(context, "service_need");
    const subject = serviceNeed === undefined ? "" : `您这个是${serviceNeed}，`;
    return `可以上门处理。${subject}收费要结合面积、所在区域和现场情况。${reply}`;
  }

  private stringSlot(context: RuntimeContext, slotName: string): string | undefined {
    const value = context.session.activeFlow?.slots[slotName] ?? context.session.slots[slotName];
    return typeof value === "string" && value.length > 0 ? value : undefined;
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
    return decision.replyHint === undefined ? flowReply : this.renderReply(decision.replyHint, context);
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

  private async resolveDialoguePolicy(context: RuntimeContext): Promise<DialoguePolicy> {
    const settings = context.tenant.settings;
    const agentConfig = await this.dependencies.tenantRuntime?.resolveAgentConfig(context);
    const agentName = agentConfig?.defaultAgentName ?? defaultSalesAgentName;

    return {
      agentName,
      identityReplyTemplate: stringSetting(settings.identityReplyTemplate, "我是{{agentName}}"),
      askCustomerLastNamePrompt: stringSetting(settings.askCustomerLastNamePrompt, "顺便问下老板贵姓？"),
      customerTitleSuffix: stringSetting(settings.customerTitleSuffix, "总"),
      collectCustomerLastName: false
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
    if (context.session.metadata.customerLastNamePromptAsked === true) return reply;
    context.session.metadata.customerLastNamePromptAsked = true;
    return `${reply}\n\n${policy.askCustomerLastNamePrompt}`;
  }

  private isIdentityQuestion(text: string): boolean {
    const normalized = text.replace(/[\s，。！？!?、,.]/g, "");
    return /^(你是谁|你是什么|你是机器人吗|你是人工吗|你是什么客服|你叫什么|怎么称呼你)$/.test(normalized);
  }

  private extractCustomerLastName(text: string): string | undefined {
    const normalized = text.trim().replace(/[\s，。！？!?、,.]/g, "");
    const explicit = /(?:免贵)?(?:我)?姓([\u4e00-\u9fa5]{1,4})/.exec(normalized);

    if (explicit !== null) {
      return this.pickLikelyLastName(explicit[1]);
    }

    return this.isLikelyLastName(normalized) ? normalized : undefined;
  }

  private pickLikelyLastName(value: string | undefined): string | undefined {
    if (value === undefined || value.length === 0) return undefined;
    const compound = value.slice(0, 2);
    if (this.isLikelyLastName(compound)) return compound;
    const single = value.slice(0, 1);
    return this.isLikelyLastName(single) ? single : undefined;
  }

  private isOnlyCustomerLastName(text: string, lastName: string): boolean {
    const normalized = text.trim().replace(/[\s，。！？!?、,.]/g, "");
    return new RegExp(`^(?:免贵)?(?:我)?姓${lastName}$`).test(normalized) || normalized === lastName;
  }

  private isLikelyLastName(value: string | undefined): value is string {
    if (value === undefined) return false;
    if (!/^[\u4e00-\u9fa5]{1,2}$/.test(value)) return false;
    const compoundLastNames = new Set(["欧阳", "司马", "上官", "诸葛", "东方", "尉迟", "公孙", "慕容", "令狐", "宇文"]);
    if (compoundLastNames.has(value)) return true;
    if (value.length !== 1) return false;
    return "赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹母".includes(value);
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

function stringSetting(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
