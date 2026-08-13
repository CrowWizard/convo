import { describe, expect, it } from "vitest";
import { ReferencePolicy } from "../src/reference/reference-policy.js";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { message } from "./helpers.js";

describe("ReferencePolicy", () => {
  it("rejects entities outside tenant, user or session scope", () => {
    const incoming = message("刚才的服务");
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: incoming.userId, tenantId: incoming.tenantId, profile: {} });
    const entity = scopedEntity("service_need", "service", "low");
    expect(new ReferencePolicy().canReuse({ ...entity, tenantId: "other" }, context)).toBe(false);
    expect(new ReferencePolicy().canReuse({ ...entity, userId: "other" }, context)).toBe(false);
    expect(new ReferencePolicy().canReuse({ ...entity, sessionId: "other" }, context)).toBe(false);
  });

  it("only reuses address, contact and order in the matching current slot", () => {
    const incoming = message("还是用刚才的地址");
    const context = createRuntimeContext(incoming, createSessionState(incoming), { id: incoming.userId, tenantId: incoming.tenantId, profile: {} });
    const policy = new ReferencePolicy();
    const address = scopedEntity("service_address", "address", "high");
    expect(policy.canReuse(address, context)).toBe(false);
    context.temp.referenceTargetSlot = "service_address";
    expect(policy.canReuse(address, context)).toBe(true);
    expect(policy.canReuse(scopedEntity("orderId", "order", "medium"), context)).toBe(false);
  });
});

function scopedEntity(slotName: string, kind: "service" | "address" | "order", sensitivity: "low" | "medium" | "high") {
  const now = new Date().toISOString();
  return {
    id: `${kind}-1`, tenantId: "tenant-1", userId: "user-1", sessionId: "session-1", kind,
    stableKey: `${kind}-value`, display: `${kind}-value`, source: { origin: "user" as const, slotName },
    sensitivity, createdAt: now, lastMentionedAt: now
  };
}
