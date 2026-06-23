import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { createBuiltInTools } from "../src/tools/built-in-tools.js";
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
});
