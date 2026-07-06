import { FlowRegistry } from "../flow/flow-registry.js";
import type { FlowDefinition } from "../flow/flow-types.js";
import type { RuntimeContext } from "../runtime/runtime-context.js";
import type { IntentRecognitionAdapter, IntentRecognitionCandidate } from "../intent/intent-recognition-adapter.js";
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
        const decision: Extract<AgentDecision, { type: "start_flow" }> = {
          type: "start_flow",
          flowName: flow.name,
          intent: intent.intent,
          confidence: intent.confidence
        };
        const secondaryIntents = this.secondaryIntents(intent.candidates, intent.intent, config.flows);

        if (secondaryIntents !== undefined) {
          decision.secondaryIntents = secondaryIntents;
        }

        if (intent.data !== undefined && Object.keys(intent.data).length > 0) {
          decision.initialSlots = intent.data;
        }

        if (intent.replyHint !== undefined) {
          decision.replyHint = intent.replyHint;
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

    if (intent !== undefined && intent.intent !== flow.intent && !this.shouldKeepActiveFlow(newSlotsFromThisRound)) {
      if (intent.replyHint !== undefined && state.slot !== undefined) {
        return this.plan({ type: "reply", reply: intent.replyHint });
      }

      const nextFlow = config.flows.getByIntent(intent.intent);

      if (nextFlow !== undefined) {
        const targetMissingSlots = this.getMissingSlots(nextFlow, {});
        const targetFlowSlots = await this.extractValidSlots(context.message.message, targetMissingSlots);

        const decision: Extract<AgentDecision, { type: "interrupt_flow" }> = {
          type: "interrupt_flow",
          fromFlowName: flow.name,
          toFlowName: nextFlow.name,
          intent: intent.intent,
          confidence: intent.confidence,
          currentFlowSlots: newSlotsFromThisRound,
          targetFlowSlots: { ...targetFlowSlots, ...(intent.data ?? {}) }
        };

        if (intent.replyHint !== undefined) {
          decision.replyHint = intent.replyHint;
        }

        return this.plan(decision);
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

  private shouldKeepActiveFlow(newSlots: Record<string, unknown>): boolean {
    return Object.keys(newSlots).length > 0;
  }

  private secondaryIntents(
    candidates: IntentRecognitionCandidate[] | undefined,
    primaryIntent: string,
    flows: FlowRegistry
  ): string[] | undefined {
    const result = (candidates ?? [])
      .filter((candidate) => candidate.intent !== primaryIntent && flows.getByIntent(candidate.intent) !== undefined)
      .map((candidate) => candidate.intent);

    return result.length === 0 ? undefined : result;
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
