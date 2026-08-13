import { describe, expect, it } from "vitest";
import { RegexExtractor } from "../src/slot/regex-extractor.js";
import { SlotManager } from "../src/slot/slot-manager.js";

describe("SlotManager", () => {
  it("extracts built-in regex slots by default", async () => {
    const manager = new SlotManager([new RegexExtractor()]);
    const slots = await manager.extractSlots(
      "订单号 AB-12345，邮箱 user@example.com，电话 13800138000，金额 ￥199.50",
      ["orderId", "email", "phone", "amount"]
    );

    expect(slots).toEqual({
      orderId: "AB-12345",
      email: "user@example.com",
      phone: "13800138000",
      amount: 199.5
    });
  });

  it("only extracts requested regex slots", async () => {
    const manager = new SlotManager([new RegexExtractor()]);

    await expect(manager.extractSlots("订单号 AB-12345，邮箱 user@example.com", ["email"]))
      .resolves.toEqual({email: "user@example.com"});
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

  it("separates service region from detailed address", async () => {
    const manager = new SlotManager();

    await expect(manager.extractSlots("上海市浦东新区", ["service_region", "service_address"]))
      .resolves.toEqual({ service_region: "上海市浦东新区" });
    await expect(manager.extractSlots("上海市浦东新区高桥小区301室", ["service_region", "service_address"]))
      .resolves.toEqual({ service_region: "上海市浦东新区" });
    await expect(manager.extractSlots(
      "上海市浦东新区高桥小区301室",
      ["service_region", "service_address"],
      "service_address"
    )).resolves.toEqual({
      service_region: "上海市浦东新区",
      service_address: "上海市浦东新区高桥小区301室"
    });
    await expect(manager.extractSlots("昆山可以上门么", ["service_region"]))
      .resolves.toEqual({ service_region: "昆山" });
  });

  it("仅在当前槽位明确询问时提取敏感服务信息", async () => {
    const manager = new SlotManager();
    const text = "上海浦东高桥小区301室，电话13000000001";

    await expect(manager.extractSlots(text, ["service_region", "service_address", "contact_info"]))
      .resolves.toEqual({ service_region: "上海" });
    await expect(manager.extractSlots(text, ["service_address", "contact_info"], "service_address"))
      .resolves.toEqual({ service_address: text });
    await expect(manager.extractSlots(text, ["service_address", "contact_info"], "contact_info"))
      .resolves.toEqual({ contact_info: "13000000001" });
  });

  it("识别预约确认的明确肯定和否定", async () => {
    const manager = new SlotManager();

    await expect(manager.extractSlots("好的，继续预约", ["appointment_confirmation"], "appointment_confirmation"))
      .resolves.toEqual({ appointment_confirmation: true });
    await expect(manager.extractSlots("暂不预约", ["appointment_confirmation"], "appointment_confirmation"))
      .resolves.toEqual({ appointment_confirmation: false });
    await expect(manager.extractSlots("我再考虑一下", ["appointment_confirmation"], "appointment_confirmation"))
      .resolves.toEqual({});
  });
});
