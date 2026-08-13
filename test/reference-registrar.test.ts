import { describe, expect, it } from "vitest";
import { ReferenceRegistrar } from "../src/reference/reference-registrar.js";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { message } from "./helpers.js";

describe("ReferenceRegistrar", () => {
  it("scopes registered entities to tenant, user and session", () => {
    const incoming = message("灭鼠", { tenantId: "tenant-a", userId: "user-a", sessionId: "session-a" });
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: incoming.userId, tenantId: incoming.tenantId, profile: {} });
    context.session.slots.service_need = "灭鼠";
    expect(new ReferenceRegistrar().registerSlots(context, ["service_need"])[0]).toMatchObject({
      tenantId: "tenant-a", userId: "user-a", sessionId: "session-a"
    });
  });
});
