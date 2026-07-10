import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { dialogueSettingsFromRecord, registerAdminRoutes } from "../src/admin/http/admin-routes.js";
import type { AppDatabase } from "../src/db/drizzle.js";

function createAppWithAdminRoutes() {
  const app = Fastify({ logger: false });
  const db = {} as AppDatabase;
  void registerAdminRoutes(app, { db, redisUrl: "redis://localhost:6379" });
  return app;
}

describe("Admin API auth boundary", () => {
  it("should return 401 for unauthenticated admin session lookup", async () => {
    const app = createAppWithAdminRoutes();
    await app.ready();

    const response = await app.inject({ method: "GET", url: "/api/admin/auth/me" });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: "unauthorized" });
    await app.close();
  });

  it("should require json content type for login", async () => {
    const app = createAppWithAdminRoutes();
    await app.ready();

    const response = await app.inject({
      method: "POST",
      url: "/api/admin/auth/login",
      headers: { "content-type": "text/plain" },
      payload: "email=admin@example.com"
    });

    expect(response.statusCode).toBe(415);
    expect(response.json()).toMatchObject({ code: "unsupported_media_type" });
    await app.close();
  });

  it("should keep customer last-name collection disabled by default", () => {
    expect(dialogueSettingsFromRecord({}).collectCustomerLastName).toBe(false);
    expect(dialogueSettingsFromRecord({ collectCustomerLastName: true }).collectCustomerLastName).toBe(true);
  });
});
