import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { InMemoryProductCatalog } from "../src/catalog/in-memory-product-catalog.js";
import { createProductTools } from "../src/tools/product-tools.js";
import type { TenantToolStore } from "../src/tools/tenant-tool-store.js";
import { ToolExecutor } from "../src/tools/tool-executor.js";
import { ToolRegistry } from "../src/tools/tool-registry.js";
import { message } from "./helpers.js";

describe("ToolExecutor", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("executes real product tools and stores results", async () => {
    const registry = new ToolRegistry();
    const catalog = new InMemoryProductCatalog([{
      id: "product-1",
      tenantId: "tenant-1",
      category: "service",
      name: "灭蟑螂服务",
      spec: "上门服务",
      description: "",
      price: "按面积报价",
      stock: "可预约",
      status: "active",
      attributes: {}
    }]);
    for (const tool of createProductTools(catalog)) registry.register(tool);
    const incoming = message("query", { tenantId: "tenant-1" });
    const context = createRuntimeContext(incoming, createSessionState(incoming), {
      id: "user-1",
      tenantId: "tenant-1",
      profile: {}
    });
    const executor = new ToolExecutor(registry);

    await expect(executor.execute("searchProducts", { query: "灭蟑螂" }, context)).resolves.toMatchObject({
      matchType: "single",
      matchCount: 1
    });
    expect(context.temp.toolResults.searchProducts).toMatchObject({ matchCount: 1 });
  });

  it("rejects unknown tools", async () => {
    const incoming = message("query");
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: "user-1", tenantId: "tenant-1", profile: {} });

    await expect(new ToolExecutor(new ToolRegistry()).execute("missing", {}, context)).rejects.toThrow("Unknown tool");
  });

  it("executes tenant HTTP tools from tenant tool configuration", async () => {
    const tenantTools: TenantToolStore = {
      getActiveTool: async (tenantId, name) => ({
        tenantId,
        name,
        description: "调用本地报价 Worker",
        inputSchema: {
          type: "object",
          required: ["type", "base", "unitPrice"],
          runtime: {
            type: "http",
            method: "POST",
            endpoint: "http://127.0.0.1:5087/{tenantId}/calc",
            timeoutMs: 1_000,
            headers: {
              "content-type": "application/json",
              authorization: "Bearer test-token"
            },
            bodyMapping: {
              type: "$input.type",
              base: "$input.base",
              unitPrice: "$input.unitPrice",
              multiplier: "$input.multiplier"
            },
            replyField: "reply"
          }
        }
      })
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      amount: 30,
      reply: "预估价格 30 元。"
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const incoming = message("query", { tenantId: "tenant-3" });
    const context = createRuntimeContext(incoming, createSessionState(incoming), {
      id: "user-1",
      tenantId: "tenant-3",
      profile: {}
    });

    const result = await new ToolExecutor(new ToolRegistry(), [], tenantTools).execute("calculateServicePrice", {
      type: "area_unit_price",
      base: 10,
      unitPrice: 3,
      multiplier: null
    }, context) as Record<string, unknown>;

    expect(fetchMock).toHaveBeenCalledWith("http://127.0.0.1:5087/tenant-3/calc", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({
        authorization: "Bearer test-token",
        "content-type": "application/json"
      }),
      body: JSON.stringify({ type: "area_unit_price", base: 10, unitPrice: 3 })
    }));
    expect(result).toMatchObject({ success: true, amount: 30, reply: "预估价格 30 元。" });
    expect(context.temp.toolResults.calculateServicePrice).toMatchObject({ amount: 30 });
  });

  it("returns safe failure reply when tenant HTTP tool request fails", async () => {
    const tenantTools: TenantToolStore = {
      getActiveTool: async (tenantId, name) => ({
        tenantId,
        name,
        description: "调用失败的报价 Worker",
        inputSchema: {
          type: "object",
          required: ["type", "base", "unitPrice"],
          runtime: {
            type: "http",
            method: "POST",
            endpoint: "http://127.0.0.1:5087/{tenantId}/calc"
          }
        }
      })
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "bad" }), { status: 500 })));
    const incoming = message("query", { tenantId: "tenant-3" });
    const context = createRuntimeContext(incoming, createSessionState(incoming), {
      id: "user-1",
      tenantId: "tenant-3",
      profile: {}
    });

    await expect(new ToolExecutor(new ToolRegistry(), [], tenantTools).execute("calculateServicePrice", {
      type: "area_unit_price",
      base: 10,
      unitPrice: 3
    }, context)).resolves.toMatchObject({
      success: false,
      error: "http_tool_http_error",
      status: 500,
      reply: expect.stringContaining("工具服务暂时不可用")
    });
  });

  it("renders fallback reply when tenant HTTP tool returns amount without reply", async () => {
    const tenantTools: TenantToolStore = {
      getActiveTool: async (tenantId, name) => ({
        tenantId,
        name,
        description: "调用本地报价 Worker",
        inputSchema: {
          type: "object",
          required: ["type", "base", "unitPrice"],
          runtime: {
            type: "http",
            method: "POST",
            endpoint: "http://127.0.0.1:5087/{tenantId}/calc",
            bodyMapping: {
              type: "$input.type",
              base: "$input.base",
              unitPrice: "$input.unitPrice"
            },
            replyField: "reply"
          }
        }
      })
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      success: true,
      amount: 600,
      quantity: 200
    }), { status: 200, headers: { "content-type": "application/json" } })));
    const incoming = message("query", { tenantId: "tenant-3" });
    const context = createRuntimeContext(incoming, createSessionState(incoming), {
      id: "user-1",
      tenantId: "tenant-3",
      profile: {}
    });

    await expect(new ToolExecutor(new ToolRegistry(), [], tenantTools).execute("calculateServicePrice", {
      type: "area_unit_price",
      base: "200平方米",
      unitPrice: 3
    }, context)).resolves.toMatchObject({
      success: true,
      amount: 600,
      reply: expect.stringContaining("600 元")
    });
  });

  it("omits null optional tool input values", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "optionalInput",
      description: "测试可选参数",
      schema: z.object({ required: z.string(), optional: z.string().optional() }),
      execute: async (input) => input
    });
    const incoming = message("query");
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: "user-1", tenantId: "tenant-1", profile: {} });

    await expect(new ToolExecutor(registry).execute("optionalInput", { required: "ok", optional: null }, context))
      .resolves.toEqual({ required: "ok" });
  });

  it("formats product search results as customer reply", async () => {
    const registry = new ToolRegistry();
    for (const tool of createProductTools(new InMemoryProductCatalog())) registry.register(tool);
    const incoming = message("order", { tenantId: "tenant-a" });
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: "user-1", tenantId: "tenant-a", profile: {} });
    const executor = new ToolExecutor(registry);

    await expect(executor.execute("formatProductReply", {
      products: [{ name: "灭蟑螂服务", spec: "上门服务", price: "按面积报价", stock: "可预约" }]
    }, context)).resolves.toMatchObject({
      reply: expect.stringContaining("灭蟑螂服务")
    });
  });

  it("only exposes approved safe facts and available sku details to product search", async () => {
    const registry = new ToolRegistry();
    const catalog = new InMemoryProductCatalog([
      {
        id: "milk-1",
        tenantId: "tenant-a",
        category: "food",
        name: "乳玉皇妃 奶制品",
        spec: "净含量 200g",
        description: "",
        price: "￥39.90",
        stock: "1 款有货，1 款无货",
        status: "active",
        attributes: {
          facts: [
            { key: "品牌", value: "乳玉皇妃", answerable: true, status: "approved" },
            { key: "配料表", value: "详见包装说明", answerable: true, status: "approved" }
          ],
          skuDetails: [
            { skuId: "sku-ok", available: true, quantity: 2, options: [{ value: "原味" }], price: "￥39.90" },
            { skuId: "sku-empty", available: true, quantity: 0, options: [{ value: "草莓味" }], price: "￥39.90" }
          ]
        }
      }
    ]);
    for (const tool of createProductTools(catalog)) registry.register(tool);
    const incoming = message("query", { tenantId: "tenant-a" });
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: "user-1", tenantId: "tenant-a", profile: {} });
    const executor = new ToolExecutor(registry);

    const result = await executor.execute("searchProducts", { query: "乳玉皇妃" }, context) as Record<string, unknown>;
    const results = result.results as Array<Record<string, unknown>>;

    expect(results[0]?.facts).toEqual([{ key: "品牌", value: "乳玉皇妃" }]);
    expect(results[0]?.skuDetails).toEqual([expect.objectContaining({ skuId: "sku-ok" })]);
  });
});
