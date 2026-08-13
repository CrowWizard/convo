import { describe, expect, it } from "vitest";
import { createTestRuntime, message } from "./helpers.js";
import { ReferenceRegistrar } from "../src/reference/reference-registrar.js";
import { currentProductAttribute } from "../src/tools/product-tools.js";
import type { ProductCatalog } from "../src/catalog/product-catalog.js";
import { createSessionState } from "../src/runtime/runtime-context.js";

describe("Reference runtime integration", () => {
  it("does not call the agent when a product ordinal is ambiguous", async () => {
    const { runtime, sessions, events } = await createTestRuntime();
    const first = message("展示商品");
    const context = await runtime["contextBuilder"].build(first);
    new ReferenceRegistrar().registerProducts(context, {
      results: [
        { id: "product-a", name: "金属杯", referenceAttributes: { material: "金属" } },
        { id: "product-b", name: "木制杯", referenceAttributes: { material: "木制" } }
      ]
    }, "listActiveProducts", true);
    await sessions.saveSession(context.session);

    const result = await runtime.handleMessage(message("第三款多少钱"));

    expect(result.reply).toContain("不能确定");
    expect(events.events.filter((event) => event.type === "tool_called")).toHaveLength(0);
    expect(events.events.some((event) => event.type === "reference_ambiguous")).toBe(true);
  });

  it("answers product attributes from current safe facts, not locator hints", () => {
    const current = {
      referenceHints: { color: "红色" },
      facts: [{ key: "颜色", value: "黑色", answerable: true, status: "approved" }],
      skuDetails: []
    };
    expect(currentProductAttribute(current, "color")).toEqual(["黑色"]);
  });

  it("rejects an LLM candidate outside the local candidate set", async () => {
    const { runtime, sessions, events } = await createTestRuntime({
      referenceCandidateSelector: { select: async () => ({ entityId: "outside", confidence: 0.99 }) }
    });
    const incoming = message("seed");
    const session = createSessionState(incoming);
    const now = new Date().toISOString();
    session.referenceState!.entities.push({
      id: "service-1", tenantId: incoming.tenantId, userId: incoming.userId, sessionId: incoming.sessionId,
      kind: "service", stableKey: "灭鼠", display: "灭鼠", source: { origin: "user", slotName: "service_need" },
      sensitivity: "low", createdAt: now, lastMentionedAt: now
    });
    await sessions.saveSession(session);

    const result = await runtime.handleMessage(message("那个"));
    expect(result.reply).toContain("不能直接复用");
    expect(events.events.some((event) => event.type === "reference_blocked" && event.payload.reason === "invalid_llm_candidate")).toBe(true);
    expect((await sessions.loadSession(incoming.tenantId, incoming.sessionId))?.metadata.referenceMetrics)
      .toMatchObject({ blocked: 1, candidateRejected: 1 });
  });

  it("fails safely when a referenced product is no longer active", async () => {
    const catalog: ProductCatalog = {
      search: async () => ({ matchType: "none", results: [] }),
      list: async () => [],
      getById: async () => undefined
    };
    const { runtime, sessions } = await createTestRuntime({ catalog });
    const incoming = message("seed");
    const session = createSessionState(incoming);
    const now = new Date().toISOString();
    session.referenceState!.entities.push({
      id: "product-ref", tenantId: incoming.tenantId, userId: incoming.userId, sessionId: incoming.sessionId,
      kind: "product", stableKey: "inactive-product", display: "旧商品", source: { origin: "tool" },
      sensitivity: "low", createdAt: now, lastMentionedAt: now
    });
    session.referenceState!.focus = { entityId: "product-ref", kind: "product" };
    await sessions.saveSession(session);

    await expect(runtime.handleMessage(message("这款有库存吗"))).resolves.toMatchObject({
      reply: expect.stringContaining("已不在有效目录")
    });
  });

  it("preserves reference state across concurrent messages", async () => {
    const { runtime, sessions } = await createTestRuntime();
    const incoming = message("seed");
    const session = createSessionState(incoming);
    const now = new Date().toISOString();
    session.referenceState!.entities.push({
      id: "service-1", tenantId: incoming.tenantId, userId: incoming.userId, sessionId: incoming.sessionId,
      kind: "service", stableKey: "灭鼠", display: "灭鼠", source: { origin: "user", slotName: "service_need" },
      sensitivity: "low", createdAt: now, lastMentionedAt: now
    });
    await sessions.saveSession(session);

    await Promise.all([runtime.handleMessage(message("你好")), runtime.handleMessage(message("嗯"))]);
    expect((await sessions.loadSession(incoming.tenantId, incoming.sessionId))?.referenceState?.entities)
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: "service-1" })]));
  });
});
