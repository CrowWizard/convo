import { describe, expect, it } from "vitest";
import { createTestRuntime, message } from "./helpers.js";

describe("interrupt and resume", () => {
  it("interrupts return flow with shipping flow", async () => {
    const { runtime } = await createTestRuntime();

    const started = await runtime.handleMessage(message("我要退货"));
    const state = started.state as { activeFlow: { flowName: string; currentState: string } | null; flowStack: Array<{ flowName: string; currentState: string }> };
    expect(state.activeFlow).toMatchObject({ flowName: "return_product", currentState: "collect_order" });

    const interrupted = await runtime.handleMessage(message("我想查询物流"));
    const intState = interrupted.state as { activeFlow: { flowName: string; currentState: string } | null; flowStack: Array<{ flowName: string; currentState: string }> };
    expect(intState.activeFlow).toMatchObject({ flowName: "query_shipping", currentState: "collect_order" });
    expect(intState.flowStack).toEqual([{ flowName: "return_product", currentState: "collect_order" }]);
  });

  it("prompts for missing slots after interrupt", async () => {
    const { runtime } = await createTestRuntime();

    await runtime.handleMessage(message("我要退货"));
    const interrupted = await runtime.handleMessage(message("我想查询物流"));

    expect(interrupted.reply).toBe("请提供需要查询物流的订单号。");
  });

  it("still asks for missing order slot after interrupt", async () => {
    const { runtime } = await createTestRuntime();

    await runtime.handleMessage(message("我要退货"));
    await runtime.handleMessage(message("我想查询物流"));
    const result = await runtime.handleMessage(message("随便聊聊"));

    expect(result.reply).toBe("请提供需要查询物流的订单号。");
  });
});
