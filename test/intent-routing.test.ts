import { describe, expect, it } from "vitest";
import { RuleBasedIntentRecognitionAdapter } from "../src/intent/rule-based-adapter.js";
import { createTestRuntime, message } from "./helpers.js";

describe("intent routing", () => {
  it("recognizes intents from tenant definitions", async () => {
    const adapter = new RuleBasedIntentRecognitionAdapter([
      intentDefinition("return_product", ["退货", "退款"]),
      intentDefinition("query_shipping", ["物流", "快递", "运单"])
    ]);

    await expect(adapter.recognize("我要退货")).resolves.toMatchObject({ intent: "return_product" });
    await expect(adapter.recognize("查询物流")).resolves.toMatchObject({ intent: "query_shipping" });
  });

  it("limits rule fallback to tenant published intents", async () => {
    const adapter = new RuleBasedIntentRecognitionAdapter([intentDefinition("greeting", ["你好", "介绍一下"])]);

    await expect(adapter.recognize("claude 有货吗")).resolves.toBeUndefined();
    await expect(adapter.recognize("你好，介绍一下")).resolves.toMatchObject({ intent: "greeting" });
  });

  it("recognizes tenant service support intents", async () => {
    const adapter = new RuleBasedIntentRecognitionAdapter([
      intentDefinition("service_guarantee_inquiry", ["质保", "保修", "复发"]),
      intentDefinition("service_discount_inquiry", ["便宜", "优惠", "打折"]),
      intentDefinition("service_price_inquiry", ["多少钱", "价格", "报价"])
    ]);

    await expect(adapter.recognize("你们这边有质保么")).resolves.toMatchObject({ intent: "service_guarantee_inquiry" });
    await expect(adapter.recognize("能便宜一点么")).resolves.toMatchObject({ intent: "service_discount_inquiry" });
    await expect(adapter.recognize("200平米除蟑螂多少钱")).resolves.toMatchObject({ intent: "service_price_inquiry" });
  });

  it("falls back to sales chat for unknown intents", async () => {
    const { runtime } = await createTestRuntime();
    const reply = await runtime.handleMessage(message("随便聊聊"));

    expect(reply.reply).toBe("亲，客服 010在的，想看产品参数、价格还是使用问题都可以直接问我");
  });
});

function intentDefinition(intentCode: string, keywords: string[]) {
  return {
    intentCode,
    name: intentCode,
    description: keywords.join(" "),
    keywords,
    examples: keywords,
    dataAttributes: []
  };
}
