import { describe, expect, it } from "vitest";
import { InMemoryKnowledgeProvider } from "../src/knowledge/in-memory-knowledge-provider.js";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { message } from "./helpers.js";

describe("InMemoryKnowledgeProvider", () => {
  it("returns sorted matches and empty results", async () => {
    const incoming = message("物流 查询");
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: "user-1", tenantId: "tenant-1", profile: {} });
    const provider = new InMemoryKnowledgeProvider();

    const results = await provider.search("物流 查询", context);
    expect(results[0]?.id).toBe("shipping-policy");
    await expect(provider.search("unmatched", context)).resolves.toEqual([]);
  });
});
