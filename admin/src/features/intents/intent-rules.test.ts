import { describe, expect, it } from "vitest";
import type { IntentRouting } from "../../lib/endpoints";
import { appendIntentRule } from "./intent-rules";

describe("appendIntentRule", () => {
  it("在 crypto.randomUUID 不可用时仍追加可编辑规则", () => {
    const rules: IntentRouting["rules"] = [{
      id: "greeting",
      intent: "greeting",
      adapter: "intento",
      examples: ["你好"]
    }];

    const result = appendIntentRule(rules, () => "new-rule-id");

    expect(result).toEqual([
      ...rules,
      {
        id: "new-rule-id",
        intent: "",
        adapter: "intento",
        examples: [],
        replyHint: undefined
      }
    ]);
    expect(result).not.toBe(rules);
  });
});
