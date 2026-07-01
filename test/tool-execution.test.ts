import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { InMemoryProductCatalog } from "../src/catalog/in-memory-product-catalog.js";
import { createBuiltInTools } from "../src/tools/built-in-tools.js";
import { createProductTools } from "../src/tools/product-tools.js";
import { ToolExecutor } from "../src/tools/tool-executor.js";
import { ToolRegistry } from "../src/tools/tool-registry.js";
import { message } from "./helpers.js";

describe("ToolExecutor", () => {
  it("executes registered tools and stores results", async () => {
    const registry = new ToolRegistry();
    for (const tool of createBuiltInTools()) {
      registry.register(tool);
    }
    const incoming = message("query");
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: "user-1", tenantId: "tenant-1", profile: {} });
    const executor = new ToolExecutor(registry);

    await expect(executor.execute("queryShipping", { orderId: "AB-12345" }, context)).resolves.toMatchObject({ status: "in_transit" });
    expect(context.temp.toolResults.queryShipping).toMatchObject({ orderId: "AB-12345" });
  });

  it("rejects unknown tools", async () => {
    const incoming = message("query");
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: "user-1", tenantId: "tenant-1", profile: {} });

    await expect(new ToolExecutor(new ToolRegistry()).execute("missing", {}, context)).rejects.toThrow("Unknown tool");
  });

  it("rejects invalid tool input", async () => {
    const registry = new ToolRegistry();
    for (const tool of createBuiltInTools()) {
      registry.register(tool);
    }
    const incoming = message("query");
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: "user-1", tenantId: "tenant-1", profile: {} });

    await expect(new ToolExecutor(registry).execute("queryShipping", {}, context)).rejects.toThrow();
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

  it("validates product id within current tenant before order tools", async () => {
    const registry = new ToolRegistry();
    const catalog = new InMemoryProductCatalog([
      {
        id: "shared-product",
        tenantId: "tenant-a",
        category: "ai_api",
        name: "A 租户产品",
        spec: "A 规格",
        description: "",
        price: "10",
        stock: "现货",
        status: "active",
        attributes: {}
      },
      {
        id: "shared-product",
        tenantId: "tenant-b",
        category: "ai_api",
        name: "B 租户产品",
        spec: "B 规格",
        description: "",
        price: "20",
        stock: "现货",
        status: "active",
        attributes: {}
      }
    ]);
    for (const tool of createProductTools(catalog)) {
      registry.register(tool);
    }
    const incoming = message("order", { tenantId: "tenant-a" });
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: "user-1", tenantId: "tenant-a", profile: {} });
    const executor = new ToolExecutor(registry);

    await expect(executor.execute("createOrder", {
      product_id: "shared-product",
      product_spec: "A 规格",
      contact_info: "user@example.com"
    }, context)).resolves.toMatchObject({
      success: true,
      tenantId: "tenant-a",
      productId: "shared-product",
      productName: "A 租户产品"
    });

    await expect(executor.execute("createTestQuota", {
      product_id: "missing-product",
      product_spec: "缺失规格"
    }, context)).resolves.toMatchObject({
      success: false,
      error: "product_not_found",
      tenantId: "tenant-a",
      productId: "missing-product"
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
