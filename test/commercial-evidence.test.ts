import { describe, expect, it } from "vitest";
import {
  commercialEvidenceSchema,
  resolveCommercialEvidence,
  type CommercialEvidence
} from "../src/policy/evidence/commercial-evidence.js";

const now = new Date("2026-07-10T00:00:00.000Z");

describe("Commercial Evidence", () => {
  it("prefers an available SKU fact over a product-level listed price", () => {
    const resolution = resolveCommercialEvidence([
      evidence("product-price", "listed_price", "catalog_product_fact", "product-1", "￥100"),
      evidence("sku-price", "listed_price", "catalog_sku_fact", "product-1", "￥90")
    ], {
      tenantId: "tenant-1",
      claim: "listed_price",
      subjectKey: "product-1",
      now
    });

    expect(resolution).toMatchObject({
      outcome: "answer_known_fact",
      evidence: [{ id: "sku-price" }]
    });
  });

  it("does not promote catalog price to a customer quote", () => {
    const resolution = resolveCommercialEvidence([
      evidence("product-price", "listed_price", "catalog_product_fact", "product-1", "￥100")
    ], {
      tenantId: "tenant-1",
      claim: "customer_quote",
      subjectKey: "product-1",
      now
    });

    expect(resolution).toEqual({
      outcome: "safe_fallback",
      reasonCodes: ["commercial_evidence_unavailable"]
    });
  });

  it("rejects evidence from another tenant or an expired source", () => {
    const otherTenant = evidence("other", "listed_price", "catalog_product_fact", "product-1", "￥50");
    otherTenant.subject.tenantId = "tenant-2";
    const expired = evidence("expired", "listed_price", "catalog_product_fact", "product-1", "￥80");
    expired.validUntil = "2026-07-09T00:00:00.000Z";

    const resolution = resolveCommercialEvidence([otherTenant, expired], {
      tenantId: "tenant-1",
      claim: "listed_price",
      subjectKey: "product-1",
      now
    });

    expect(resolution.outcome).toBe("safe_fallback");
  });

  it("hands off when equally authoritative evidence conflicts", () => {
    const resolution = resolveCommercialEvidence([
      quoteEvidence("quote-a", "product-1", "100"),
      quoteEvidence("quote-b", "product-1", "120")
    ], {
      tenantId: "tenant-1",
      claim: "customer_quote",
      subjectKey: "product-1",
      now
    });

    expect(resolution).toMatchObject({
      outcome: "handoff_to_human",
      reasonCodes: ["commercial_evidence_conflict"]
    });
  });

  it("forbids pending evaluation evidence from carrying an amount", () => {
    expect(() => commercialEvidenceSchema.parse({
      id: "evaluation-1",
      claim: "customer_quote",
      subject: { tenantId: "tenant-1", subjectKey: "product-1" },
      classification: "evaluation_required",
      status: "pending",
      value: { amount: "100" },
      source: { sourceId: "evaluation" },
      observedAt: now.toISOString(),
      constraints: []
    })).toThrow();
  });
});

function quoteEvidence(id: string, subjectKey: string, amount: string): CommercialEvidence {
  return commercialEvidenceSchema.parse({
    id,
    claim: "customer_quote",
    subject: { tenantId: "tenant-1", subjectKey },
    classification: "tenant_tool_result",
    status: "authoritative",
    value: { amount, currency: "CNY" },
    source: { sourceId: id, toolName: "quoteTool" },
    observedAt: now.toISOString(),
    constraints: []
  });
}

function evidence(
  id: string,
  claim: CommercialEvidence["claim"],
  classification: CommercialEvidence["classification"],
  subjectKey: string,
  text: string
): CommercialEvidence {
  return commercialEvidenceSchema.parse({
    id,
    claim,
    subject: { tenantId: "tenant-1", subjectKey },
    classification,
    status: "authoritative",
    value: { text },
    source: {
      sourceId: id,
      toolName: classification === "tenant_tool_result" ? "quoteTool" : undefined
    },
    observedAt: now.toISOString(),
    constraints: []
  });
}
