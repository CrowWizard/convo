import type { FlowDefinition, FlowRuntimeState, FlowSnapshot } from "../flow/flow-types.js";
import type { SessionState } from "../runtime/runtime-context.js";

export class FlowStackManager {
  public pushFlow(session: SessionState, flow: FlowDefinition, flowVersion?: number): void {
    if (session.activeFlow !== undefined) {
      const snapshot: FlowSnapshot = {
        flowName: session.activeFlow.flowName,
        currentState: session.activeFlow.currentState,
        slots: { ...session.activeFlow.slots }
      };

      if (session.activeFlow.flowVersion !== undefined) {
        snapshot.flowVersion = session.activeFlow.flowVersion;
      }

      session.flowStack.push(snapshot);
    }

    session.activeFlow = {
      flowName: flow.name,
      currentState: flow.initial_state,
      slots: {},
      completed: false
    };

    if (flowVersion !== undefined) {
      session.activeFlow.flowVersion = flowVersion;
    }

    session.flowStates[flow.name] = session.activeFlow;
  }

  public popFlow(session: SessionState): string | undefined {
    const snapshot = session.flowStack.pop();

    if (snapshot === undefined) {
      delete session.activeFlow;
      return undefined;
    }

    const resumed: FlowRuntimeState = {
      flowName: snapshot.flowName,
      currentState: snapshot.currentState,
      slots: { ...snapshot.slots },
      completed: false
    };

    if (snapshot.flowVersion !== undefined) {
      resumed.flowVersion = snapshot.flowVersion;
    }

    session.activeFlow = resumed;
    session.flowStates[snapshot.flowName] = session.activeFlow;
    return snapshot.flowName;
  }

  public resumePreviousFlow(session: SessionState): string | undefined {
    return this.popFlow(session);
  }

  public activeFlow(session: SessionState): string | undefined {
    return session.activeFlow?.flowName;
  }
}
