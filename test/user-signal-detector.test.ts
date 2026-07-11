import { describe, expect, it } from "vitest";
import { detectUserSignal } from "../src/policy/signals/user-signal-detector.js";

describe("UserSignalDetector", () => {
  it.each([
    ["太贵了，便宜点", "price_objection"],
    ["别人家 80 元", "competitor_compare"],
    ["先不说这个", "slot_avoidance"],
    ["你好，在吗", "smalltalk"],
    ["这个是正品吗", "trust_question"],
    ["算了，不买了", "disengagement"]
  ] as const)("detects %s", (text, signal) => {
    expect(detectUserSignal(text).signals).toContain(signal);
  });

  it("extracts price and budget entities without authorizing business actions", () => {
    const detection = detectUserSignal("别人家 80 元，我预算 100");

    expect(detection.entities).toMatchObject({ competitorPrice: "80", customerBudget: "100" });
    expect(detection.signals).toContain("competitor_compare");
  });
});
