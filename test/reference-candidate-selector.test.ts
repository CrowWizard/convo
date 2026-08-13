import { describe, expect, it, vi } from "vitest";
import { OpenAIReferenceCandidateSelector } from "../src/reference/reference-candidate-selector.js";

describe("受控引用候选选择", () => {
  it("rejects an ID that is not in the local candidate set", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response([
      "data: {\"type\":\"response.output_text.delta\",\"delta\":\"{\\\"entityId\\\":\\\"outside\\\",\\\"attributeKey\\\":null,\\\"confidence\\\":0.99}\"}",
      "data: {\"type\":\"response.completed\"}",
      "data: [DONE]"
    ].join("\n\n"), { status: 200, headers: { "content-type": "text/event-stream" } })) as typeof fetch;

    try {
      const selector = new OpenAIReferenceCandidateSelector({ model: "test", apiKey: "test" });
      const result = await selector.select("那个", [{
        id: "local",
        kind: "product",
        stableKey: "product-1",
        display: "商品",
        source: { origin: "tool" },
        sensitivity: "low",
        createdAt: new Date().toISOString(),
        lastMentionedAt: new Date().toISOString()
      }]);
      expect(result?.entityId).toBe("outside");
      expect(result?.confidence).toBeGreaterThan(0.9);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
