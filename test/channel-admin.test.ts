import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { registerChannelAdminRoutes } from "../src/admin/http/channel-admin-routes.js";
import type { AppDatabase } from "../src/db/drizzle.js";

describe("Channel Admin API auth boundary", () => {
  it("should reject unauthenticated channel capabilities lookup", async () => {
    const app = Fastify({ logger: false });
    await registerChannelAdminRoutes(app, { db: {} as AppDatabase });
    await app.ready();

    const response = await app.inject({ method: "GET", url: "/api/admin/channels/capabilities" });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: "unauthorized" });
    await app.close();
  });
});
