import { describe, expect, it } from "vitest";
import { SlotManager } from "../src/slot/slot-manager.js";

describe("SlotManager", () => {
  it("returns empty when no extractors configured", async () => {
    const manager = new SlotManager();
    const slots = await manager.extractSlots("order AB-12345", ["orderId"]);

    expect(slots).toEqual({});
  });

  it("reports validation failures", () => {
    const manager = new SlotManager();

    expect(manager.validateSlots({ email: "bad", amount: 0 }).valid).toBe(false);
  });

  it("finds missing slots", () => {
    const manager = new SlotManager();

    expect(manager.missingSlots(["orderId", "email"], { orderId: "AB-123" })).toEqual(["email"]);
  });

  it("treats null slots as missing and does not merge null values", () => {
    const manager = new SlotManager();
    const slots = { orderId: "AB-123", email: "user@example.com" };

    manager.mergeSlots(slots, { orderId: null, email: undefined, phone: "13800138000" });

    expect(slots).toEqual({ orderId: "AB-123", email: "user@example.com", phone: "13800138000" });
    expect(manager.missingSlots(["orderId", "usage_scenario"], { orderId: "AB-123", usage_scenario: null })).toEqual(["usage_scenario"]);
  });
});
