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

  it("answers a trust side question and resumes the interrupted flow", async () => {
    const { runtime } = await createTestRuntime();

    await runtime.handleMessage(message("我要退货"));
    const sideQuestion = await runtime.handleMessage(message("售后靠谱吗"));
    const sideState = sideQuestion.state as { activeFlow: { flowName: string; currentState: string } | null; flowStack: unknown[] };

    expect(sideQuestion.reply).toContain("当前没有找到适用且有效的审核资料");
    expect(sideState.activeFlow).toMatchObject({ flowName: "return_product", currentState: "collect_order" });
    expect(sideState.flowStack).toHaveLength(0);
  });

  it("keeps replies short when user is impatient during slot collection", async () => {
    const { runtime } = await createTestRuntime();

    await runtime.handleMessage(message("我要退货"));
    const result = await runtime.handleMessage(message("别问了"));

    expect(result.reply).toContain("先不急");
    expect((result.reply.match(/[？?]/g) ?? [])).toHaveLength(0);
  });
});
