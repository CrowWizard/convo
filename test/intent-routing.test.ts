import { describe, expect, it } from "vitest";
import { RuleBasedIntentRecognitionAdapter } from "../src/intent/rule-based-adapter.js";
import { IntentoAdapter } from "../src/intent/intento-adapter.js";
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

  it("returns secondary candidates for compound service questions", async () => {
    const adapter = new RuleBasedIntentRecognitionAdapter([
      intentDefinition("service_price_inquiry", ["收费", "多少钱", "怎么收费"]),
      intentDefinition("service_inquiry", ["可以上门服务", "家里有蟑螂怎么办"])
    ]);

    const result = await adapter.recognize("我家有很多蟑螂，很头痛，你们可以上门服务么？还有怎么收费的？");

    expect(result).toMatchObject({ intent: "service_price_inquiry" });
    expect(result?.candidates?.map((candidate) => candidate.intent)).toEqual([
      "service_price_inquiry",
      "service_inquiry"
    ]);
  });

  it("promotes specific rule candidate when Intento returns broad service inquiry", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({
      status: "completed",
      output_text: JSON.stringify({
        code: "intent-recognized",
        output: {
          intent_code: "service_inquiry",
          data: {},
          reply_hint: "亲，我们提供上门灭蟑螂服务的，方便告诉我大概多大面积吗？",
          reply_hint_slot: "area_size",
          missing_data: null,
          message: null
        }
      })
    }), { status: 200 }) as typeof originalFetch extends (...args: unknown[]) => infer R ? R : never;

    try {
      const adapter = new IntentoAdapter({
        projectDescription: "除虫上门服务",
        intents: [
          {
            ...intentDefinition("service_inquiry", ["可以上门服务", "家里有蟑螂怎么办"]),
            dataAttributes: [{
              id: "area_size",
              name: "服务面积",
              description: "需要处理的面积",
              type: "string",
              required: true
            }]
          },
          intentDefinition("service_price_inquiry", ["收费", "多少钱", "怎么收费"])
        ],
        model: "test-model",
        apiKey: "test-key"
      });

      const result = await adapter.recognize("我家有很多蟑螂，很头痛，你们可以上门服务么？还有怎么收费的？");

      expect(result).toMatchObject({
        intent: "service_price_inquiry",
        replyHint: {
          text: "亲，我们提供上门灭蟑螂服务的，方便告诉我大概多大面积吗？",
          slot: "area_size"
        }
      });
      expect(result?.candidates?.map((candidate) => candidate.intent)).toEqual([
        "service_price_inquiry",
        "service_inquiry"
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("falls back to rule recognition when Responses API fails", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response("unsupported endpoint", { status: 404 }) as
      typeof originalFetch extends (...args: unknown[]) => infer R ? R : never;

    try {
      const adapter = new IntentoAdapter({
        projectDescription: "除虫上门服务",
        intents: [intentDefinition("service_price_inquiry", ["收费", "多少钱", "怎么收费"])],
        model: "test-model",
        apiKey: "test-key"
      });

      await expect(adapter.recognize("怎么收费")).resolves.toMatchObject({
        intent: "service_price_inquiry",
        confidence: 0.95
      });
      await expect(adapter.recognize("怎么")).resolves.toBeUndefined();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("falls back to sales chat for unknown intents", async () => {
    const { runtime } = await createTestRuntime();
    const reply = await runtime.handleMessage(message("随便聊聊"));

    expect(reply.reply).toBe("亲，在的，想看产品参数、价格还是使用问题都可以直接问我");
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
