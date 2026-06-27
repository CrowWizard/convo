import { describe, expect, it } from "vitest";
import { RuleBasedIntentRecognitionAdapter } from "../src/intent/rule-based-adapter.js";
import { createTestRuntime, message } from "./helpers.js";

describe("intent routing", () => {
  it("recognizes return and shipping intents", async () => {
    const adapter = new RuleBasedIntentRecognitionAdapter();

    await expect(adapter.recognize("我要退货")).resolves.toMatchObject({ intent: "return_product" });
    await expect(adapter.recognize("查询物流")).resolves.toMatchObject({ intent: "query_shipping" });
  });

  it("limits rule fallback to tenant published intents", async () => {
    const adapter = new RuleBasedIntentRecognitionAdapter(["greeting"]);

    await expect(adapter.recognize("claude 有货吗")).resolves.toBeUndefined();
    await expect(adapter.recognize("你好，介绍一下")).resolves.toMatchObject({ intent: "greeting" });
  });

  it("falls back to sales chat for unknown intents", async () => {
    const { runtime } = await createTestRuntime();
    const reply = await runtime.handleMessage(message("随便聊聊"));

    expect(reply.reply).toBe("亲，客服 010在的，想看产品参数、价格还是使用问题都可以直接问我");
  });
});
