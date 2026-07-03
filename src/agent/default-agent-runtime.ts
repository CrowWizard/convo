import { FlowRegistry } from "../flow/flow-registry.js";
import type { FlowDefinition } from "../flow/flow-types.js";
import type { RuntimeContext } from "../runtime/runtime-context.js";
import type { IntentRecognitionAdapter } from "../intent/intent-recognition-adapter.js";
import { SlotManager } from "../slot/slot-manager.js";
import {
  StaticTenantRuntimeConfigResolver,
  type TenantAgentRuntimeConfig,
  type TenantRuntimeConfigResolver
} from "../runtime/tenant-runtime-config.js";
import { createSalesOpeningReply, type CustomerChatProvider } from "./customer-chat-provider.js";
import type { AgentDecision, AgentPlan, AgentRuntime } from "./agent-runtime.js";

export class DefaultAgentRuntime implements AgentRuntime {
  private readonly configResolver: TenantRuntimeConfigResolver;
  private readonly slots: SlotManager;
  private readonly customerChat: CustomerChatProvider | undefined;

  public constructor(
    configResolver: TenantRuntimeConfigResolver,
    slots: SlotManager,
    customerChat?: CustomerChatProvider
  );
  public constructor(
    flows: FlowRegistry,
    intents: IntentRecognitionAdapter,
    slots: SlotManager,
    customerChat?: CustomerChatProvider,
    salesAgentName?: string
  );
  public constructor(
    first: TenantRuntimeConfigResolver | FlowRegistry,
    second: SlotManager | IntentRecognitionAdapter,
    third?: SlotManager | CustomerChatProvider,
    fourth?: CustomerChatProvider,
    fifth?: string
  ) {
    if (first instanceof FlowRegistry) {
      this.configResolver = new StaticTenantRuntimeConfigResolver(first, second as IntentRecognitionAdapter, fifth);
      this.slots = third as SlotManager;
      this.customerChat = fourth;
      return;
    }

    this.configResolver = first;
    this.slots = second as SlotManager;
    this.customerChat = third as CustomerChatProvider | undefined;
  }

  public async decide(context: RuntimeContext): Promise<AgentPlan> {
    const config = await this.configResolver.resolveAgentConfig(context);

    if (context.session.activeFlow !== undefined) {
      return this.decideActiveFlow(context, config);
    }

    return this.decideWithoutActiveFlow(context, config);
  }

  private async decideWithoutActiveFlow(context: RuntimeContext, config: TenantAgentRuntimeConfig): Promise<AgentPlan> {
    const intent = await config.intents.recognize(context.message.message, context);

    if (intent !== undefined) {
      const flow = config.flows.getByIntent(intent.intent);

      if (flow !== undefined) {
        const decision: AgentDecision = {
          type: "start_flow",
          flowName: flow.name,
          intent: intent.intent,
          confidence: intent.confidence
        };

        if (intent.data !== undefined && Object.keys(intent.data).length > 0) {
          decision.initialSlots = intent.data;
        }

        return this.plan(decision);
      }
    }

    return this.plan({
      type: "reply",
      reply: await this.createSalesFallbackReply(context, config)
    });
  }

  private async decideActiveFlow(context: RuntimeContext, config: TenantAgentRuntimeConfig): Promise<AgentPlan> {
    const activeFlow = context.session.activeFlow;

    if (activeFlow === undefined) {
      return this.decide(context);
    }

    const flow = await this.configResolver.getFlowDefinition(
      context.session.tenantId,
      activeFlow.flowName,
      activeFlow.flowVersion
    );

    if (flow === undefined) {
      return this.recoverFromInvalidActiveFlow(context, `missing_flow:${activeFlow.flowName}`);
    }

    const state = flow.states[activeFlow.currentState];

    if (state === undefined) {
      return this.recoverFromInvalidActiveFlow(context, `missing_state:${activeFlow.currentState}`);
    }

    const extracted = await this.extractValidSlots(context.message.message, this.getFlowSlots(flow), state.slot);
    const intent = await config.intents.recognize(context.message.message, context);

    const llmSlots = intent?.data ?? {};
    const mergedSlots = { ...activeFlow.slots, ...extracted, ...llmSlots };
    const newSlotsFromThisRound = { ...extracted, ...llmSlots };

    if (intent !== undefined && intent.intent !== flow.intent && !this.shouldKeepActiveFlow(state.slot, newSlotsFromThisRound)) {
      const nextFlow = config.flows.getByIntent(intent.intent);

      if (nextFlow !== undefined) {
        const targetMissingSlots = this.getMissingSlots(nextFlow, {});
        const targetFlowSlots = await this.extractValidSlots(context.message.message, targetMissingSlots);

        return this.plan({
          type: "interrupt_flow",
          fromFlowName: flow.name,
          toFlowName: nextFlow.name,
          intent: intent.intent,
          confidence: intent.confidence,
          currentFlowSlots: newSlotsFromThisRound,
          targetFlowSlots: { ...targetFlowSlots, ...(intent.data ?? {}) }
        });
      }
    }

    if (Object.keys(newSlotsFromThisRound).length > 0) {
      const decisions: AgentDecision[] = [{ type: "update_slots", flowName: flow.name, slots: newSlotsFromThisRound }];

      if (state.slot !== undefined && (mergedSlots[state.slot] === undefined || mergedSlots[state.slot] === null)) {
        const reply = intent?.replyHint ?? state.prompt ?? `请提供 ${state.slot}。`;
        decisions.push({ type: "reply", reply });
      } else {
        decisions.push({ type: "continue_flow", flowName: flow.name });
      }

      return { decisions };
    }

    if (state.slot === undefined || (mergedSlots[state.slot] !== undefined && mergedSlots[state.slot] !== null)) {
      return this.plan({ type: "continue_flow", flowName: flow.name });
    }

    const reply = intent?.replyHint ?? state.prompt ?? `请提供 ${state.slot}。`;
    return this.plan({ type: "reply", reply });
  }

  private async createSalesFallbackReply(context: RuntimeContext, config: TenantAgentRuntimeConfig): Promise<string> {
    const reply = await this.customerChat?.reply(context.message.message, context, {
      name: config.defaultAgentName,
      personaPrompt: config.defaultAgentPersonaPrompt,
      businessContext: config.businessContext
    });

    return reply ?? createSalesOpeningReply(config.defaultAgentName);
  }

  private getMissingSlots(flow: FlowDefinition, slots: Record<string, unknown>): string[] {
    const missingSlots: string[] = [];

    for (const state of Object.values(flow.states)) {
      if ((state.slot !== undefined && (slots[state.slot] === undefined || slots[state.slot] === null)) && !missingSlots.includes(state.slot)) {
        missingSlots.push(state.slot);
      }
    }

    return missingSlots;
  }

  private getFlowSlots(flow: FlowDefinition): string[] {
    return Object.values(flow.states)
      .map((state) => state.slot)
      .filter((slot): slot is string => slot !== undefined);
  }

  private shouldKeepActiveFlow(currentSlot: string | undefined, newSlots: Record<string, unknown>): boolean {
    if (currentSlot === undefined) return false;
    return newSlots[currentSlot] !== undefined && newSlots[currentSlot] !== null;
  }

  private async extractValidSlots(
    text: string,
    requiredSlots: string[],
    currentSlot?: string | undefined
  ): Promise<Record<string, unknown>> {
    if (requiredSlots.length === 0) {
      return {};
    }

    const extracted = await this.slots.extractSlots(text, requiredSlots, currentSlot);
    const validation = this.slots.validateSlots(extracted);

    if (!validation.valid) {
      return {};
    }

    return extracted;
  }

  private async recoverFromInvalidActiveFlow(context: RuntimeContext, reason: string): Promise<AgentPlan> {
    const config = await this.configResolver.resolveAgentConfig(context);
    const fallbackPlan = await this.decideWithoutActiveFlow(context, config);

    return {
      decisions: [
        { type: "clear_active_flow", reason },
        ...fallbackPlan.decisions
      ]
    };
  }

  private plan(decision: AgentDecision): AgentPlan {
    return { decisions: [decision] };
  }
}
