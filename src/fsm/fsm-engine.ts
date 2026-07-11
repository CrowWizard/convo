import type { FlowDefinition, FlowRuntimeState, FlowStateDefinition } from "../flow/flow-types.js";
import type { SessionState } from "../runtime/runtime-context.js";
import { TransitionEvaluator } from "./transition-evaluator.js";

export type FsmAdvanceResult =
  | { type: "prompt"; reply: string; stateName: string }
  | {
      type: "tool";
      toolName: string;
      input: Record<string, unknown>;
      nextState: string | undefined;
      stateName: string;
      policy: FlowStateDefinition["policy"];
    }
  | { type: "completed"; reply: string; stateName: string };

export class FsmEngine {
  public constructor(private readonly transitions = new TransitionEvaluator()) {}

  public startFlow(flow: FlowDefinition, session: SessionState, flowVersion?: number): FlowRuntimeState {
    const runtime: FlowRuntimeState = {
      flowName: flow.name,
      currentState: flow.initial_state,
      slots: {},
      completed: false
    };

    if (flowVersion !== undefined) {
      runtime.flowVersion = flowVersion;
    }

    session.activeFlow = runtime;
    session.flowStates[flow.name] = runtime;
    return runtime;
  }

  public resume(flow: FlowDefinition, session: SessionState): FlowRuntimeState {
    const existing = session.flowStates[flow.name];

    if (existing === undefined) {
      return this.startFlow(flow, session);
    }

    session.activeFlow = existing;
    return existing;
  }

  public advance(flow: FlowDefinition, session: SessionState): FsmAdvanceResult {
    const activeFlow = this.ensureActiveFlow(flow, session);
    const state = this.getCurrentState(flow, session);

    if (state.terminal) {
      activeFlow.completed = true;
      return {
        type: "completed",
        reply: state.prompt ?? "流程已完成。",
        stateName: activeFlow.currentState
      };
    }

    if (state.slot !== undefined && (activeFlow.slots[state.slot] === undefined || activeFlow.slots[state.slot] === null)) {
      return {
        type: "prompt",
        reply: state.prompt ?? `请提供 ${state.slot}。`,
        stateName: activeFlow.currentState
      };
    }

    if (state.tool !== undefined) {
      return {
        type: "tool",
        toolName: state.tool.name,
        input: state.tool.input,
        nextState: state.next,
        stateName: activeFlow.currentState,
        policy: state.policy
      };
    }

    if (state.prompt !== undefined && state.next !== undefined && state.slot === undefined && state.tool === undefined && state.transitions === undefined) {
      const stateName = activeFlow.currentState;
      this.moveToState(flow, session, state.next);
      return {
        type: "prompt",
        reply: state.prompt,
        stateName
      };
    }

    const nextState = this.transitions.evaluate(state, activeFlow.slots);

    if (nextState === undefined) {
      return {
        type: "prompt",
        reply: state.prompt ?? "请继续。",
        stateName: activeFlow.currentState
      };
    }

    this.moveToState(flow, session, nextState);
    return this.advance(flow, session);
  }

  public complete(flow: FlowDefinition, session: SessionState): void {
    const activeFlow = this.ensureActiveFlow(flow, session);
    activeFlow.completed = true;
    delete session.flowStates[flow.name];
    delete session.activeFlow;
  }

  public getCurrentState(flow: FlowDefinition, session: SessionState): FlowStateDefinition {
    const activeFlow = this.ensureActiveFlow(flow, session);
    const state = flow.states[activeFlow.currentState];

    if (state === undefined) {
      throw new Error(`State ${activeFlow.currentState} is not defined in flow ${flow.name}`);
    }

    return state;
  }

  public moveToState(flow: FlowDefinition, session: SessionState, stateName: string): void {
    const activeFlow = this.ensureActiveFlow(flow, session);

    if (flow.states[stateName] === undefined) {
      throw new Error(`State ${stateName} is not defined in flow ${flow.name}`);
    }

    activeFlow.currentState = stateName;
    session.flowStates[flow.name] = activeFlow;
  }

  private ensureActiveFlow(flow: FlowDefinition, session: SessionState): FlowRuntimeState {
    if (session.activeFlow !== undefined && session.activeFlow.flowName === flow.name) {
      return session.activeFlow;
    }

    return this.resume(flow, session);
  }
}
