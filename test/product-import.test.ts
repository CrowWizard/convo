import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { registerProductAdminRoutes } from "../src/admin/http/product-admin-routes.js";
import type { AppDatabase } from "../src/db/drizzle.js";
import { extractTaobaoItemId, isTaobaoItemUrl, normalizeTaobaoUrl } from "../src/products/import/taobao-adapter.js";

describe("Product import taobao helpers", () => {
  it("should normalize taobao item url", () => {
    const url = normalizeTaobaoUrl("https://item.taobao.com/item.htm?id=123456&spm=a21");

    expect(url).toBe("https://item.taobao.com/item.htm?id=123456");
    expect(extractTaobaoItemId(url ?? "")).toBe("123456");
    expect(isTaobaoItemUrl(url ?? "")).toBe(true);
  });
});

describe("Product Admin API auth boundary", () => {
  it("should reject unauthenticated product import capabilities lookup", async () => {
    const app = Fastify({ logger: false });
    await registerProductAdminRoutes(app, { db: {} as AppDatabase });
    await app.ready();

    const response = await app.inject({ method: "GET", url: "/api/admin/product-import/capabilities" });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: "unauthorized" });
    await app.close();
  });
});
