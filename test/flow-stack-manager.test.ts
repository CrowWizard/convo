import { describe, expect, it } from "vitest";
import type { FlowDefinition } from "../src/flow/flow-types.js";
import { createSessionState } from "../src/runtime/runtime-context.js";
import { FlowStackManager } from "../src/stack/flow-stack-manager.js";
import { message } from "./helpers.js";

const firstFlow: FlowDefinition = { name: "first", intent: "first", initial_state: "start", states: { start: { terminal: true } } };
const secondFlow: FlowDefinition = { name: "second", intent: "second", initial_state: "start", states: { start: { terminal: true } } };

describe("FlowStackManager", () => {
  it("pushes, pops and resumes flows", () => {
    const session = createSessionState(message("start"));
    const stack = new FlowStackManager();

    stack.pushFlow(session, firstFlow);
    session.activeFlow !== undefined && (session.activeFlow.currentState = "waiting");
    stack.pushFlow(session, secondFlow);

    expect(stack.activeFlow(session)).toBe("second");
    expect(stack.resumePreviousFlow(session)).toBe("first");
    expect(session.activeFlow?.currentState).toBe("waiting");
  });
});
