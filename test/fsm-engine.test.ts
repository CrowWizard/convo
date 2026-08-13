import { describe, expect, it } from "vitest";
import { FsmEngine } from "../src/fsm/fsm-engine.js";
import { flowStateDefinitionSchema, type FlowDefinition } from "../src/flow/flow-types.js";
import { createSessionState } from "../src/runtime/runtime-context.js";
import { message } from "./helpers.js";

const flow: FlowDefinition = {
  name: "test_flow",
  intent: "test",
  initial_state: "collect_order",
  states: {
    collect_order: { slot: "orderId", prompt: "订单号？", next: "done", terminal: false },
    done: { prompt: "完成", terminal: true }
  }
};

describe("FsmEngine", () => {
  it("starts and prompts for missing slots", () => {
    const session = createSessionState(message("start"));
    const fsm = new FsmEngine();

    fsm.startFlow(flow, session);
    const result = fsm.advance(flow, session);

    expect(result).toEqual({ type: "prompt", reply: "订单号？", stateName: "collect_order" });
    expect(fsm.getCurrentState(flow, session).slot).toBe("orderId");
  });

  it("advances to terminal after slot is present", () => {
    const session = createSessionState(message("start"));
    const fsm = new FsmEngine();

    fsm.startFlow(flow, session);
    session.activeFlow?.slots !== undefined && (session.activeFlow.slots.orderId = "AB-12345");

    expect(fsm.advance(flow, session)).toEqual({ type: "completed", reply: "完成", stateName: "done" });
  });

  it("supports branch transitions", () => {
    const branchFlow: FlowDefinition = {
      name: "branch_flow",
      intent: "branch",
      initial_state: "choice",
      states: {
        choice: { slot: "choice", transitions: { yes: "yes_done", default: "no_done" }, terminal: false },
        yes_done: { prompt: "yes", terminal: true },
        no_done: { prompt: "no", terminal: true }
      }
    };
    const session = createSessionState(message("start"));
    const fsm = new FsmEngine();

    fsm.startFlow(branchFlow, session);
    session.activeFlow?.slots !== undefined && (session.activeFlow.slots.choice = "yes");

    expect(fsm.advance(branchFlow, session)).toEqual({ type: "completed", reply: "yes", stateName: "yes_done" });
  });

  it("rejects incomplete commercial Tool state policies", () => {
    expect(() => flowStateDefinitionSchema.parse({
      tool: { name: "quoteTool", input: {} },
      policy: { skillIds: [], allowedTools: ["quoteTool"], commercialClaim: "customer_quote" },
      terminal: false
    })).toThrow("subjectKeySlot");

    expect(() => flowStateDefinitionSchema.parse({
      tool: { name: "quoteTool", input: {} },
      policy: { skillIds: [], allowedTools: [] },
      terminal: false
    })).toThrow("tool.name");

    expect(() => flowStateDefinitionSchema.parse({
      prompt: "价格",
      policy: {
        skillIds: [],
        allowedTools: [],
        commercialClaim: "listed_price",
        subjectKeySlot: "product_id"
      },
      terminal: false
    })).toThrow("Tool state");
  });

  it("accepts optional policy semantics and slot policy fields", () => {
    expect(flowStateDefinitionSchema.parse({
      slot: "budget",
      slotPolicy: { required: false, sensitivity: "medium", canSkip: true },
      policy: {
        skillIds: ["price-negotiation"],
        action: "ask_budget",
        style: "concise",
        constraints: ["no_price_promise"],
        riskLevel: "medium"
      },
      terminal: false
    })).toMatchObject({
      slot: "budget",
      policy: { action: "ask_budget", riskLevel: "medium" }
    });
  });

  it("rejects canSkip for a required slot", () => {
    expect(() => flowStateDefinitionSchema.parse({
      slot: "budget",
      slotPolicy: {required: true, canSkip: true},
      terminal: false
    })).toThrow("必填 Slot 不允许 canSkip=true");
  });

  it("returns prompt-only states and moves to the next state", () => {
    const promptFlow: FlowDefinition = {
      name: "prompt_flow",
      intent: "prompt",
      initial_state: "clarify",
      states: {
        clarify: { prompt: "请说具体一点", next: "collect_spec", terminal: false },
        collect_spec: { slot: "spec", prompt: "规格？", terminal: false }
      }
    };
    const session = createSessionState(message("start"));
    const fsm = new FsmEngine();

    fsm.startFlow(promptFlow, session);

    expect(fsm.advance(promptFlow, session)).toEqual({ type: "prompt", reply: "请说具体一点", stateName: "clarify" });
    expect(session.activeFlow?.currentState).toBe("collect_spec");
  });
});
