import { z } from "zod";

export const commercialClaimSchema = z.enum([
  "listed_price",
  "current_sku_price",
  "customer_quote",
  "discount_eligibility",
  "discount_offer",
  "availability"
]);

export const commercialEvidenceSchema = z.object({
  id: z.string().min(1),
  claim: commercialClaimSchema,
  subject: z.object({
    tenantId: z.string().min(1),
    subjectKey: z.string().min(1),
    productId: z.string().min(1).optional(),
    skuId: z.string().min(1).optional()
  }).strict(),
  classification: z.enum([
    "catalog_sku_fact",
    "catalog_product_fact",
    "tenant_tool_result",
    "evaluation_required",
    "human_required"
  ]),
  status: z.enum(["authoritative", "approved", "pending", "unavailable"]),
  value: z.object({
    amount: z.string().trim().min(1).max(100).optional(),
    currency: z.string().trim().min(1).max(20).optional(),
    text: z.string().trim().min(1).max(300).optional()
  }).strict().optional(),
  source: z.object({
    sourceId: z.string().min(1),
    sourceVersion: z.string().min(1).optional(),
    toolName: z.string().min(1).optional()
  }).strict(),
  observedAt: z.string().datetime(),
  validUntil: z.string().datetime().optional(),
  constraints: z.array(z.string().min(1)).default([])
}).strict().superRefine((evidence, context) => {
  if (evidence.classification === "tenant_tool_result" && evidence.source.toolName === undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["source", "toolName"],
      message: "tenant_tool_result 必须声明 toolName"
    });
  }

  if (
    (evidence.classification === "evaluation_required" || evidence.classification === "human_required") &&
    evidence.value?.amount !== undefined
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["value", "amount"],
      message: "待评估或人工处理的证据不得携带金额"
    });
  }

  if (evidence.claim === "customer_quote" || evidence.claim === "discount_offer") {
    if (evidence.value?.amount === undefined || evidence.value.currency === undefined || evidence.value.text !== undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["value"],
        message: "客户报价和正式优惠必须使用 amount + currency，禁止自由文本"
      });
    }
  }

  if (evidence.claim === "current_sku_price" && evidence.subject.skuId === undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["subject", "skuId"],
      message: "SKU 当前价格必须绑定 skuId"
    });
  }
});

export const commercialResolutionSchema = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("answer_known_fact"),
    evidence: z.array(commercialEvidenceSchema).min(1),
    reasonCodes: z.array(z.string())
  }).strict(),
  z.object({
    outcome: z.literal("handoff_to_human"),
    evidence: z.array(commercialEvidenceSchema),
    reasonCodes: z.array(z.string())
  }).strict(),
  z.object({
    outcome: z.literal("safe_fallback"),
    reasonCodes: z.array(z.string())
  }).strict()
]);

export type CommercialClaim = z.infer<typeof commercialClaimSchema>;
export type CommercialEvidence = z.infer<typeof commercialEvidenceSchema>;
export type CommercialResolution = z.infer<typeof commercialResolutionSchema>;

export function isUsableCommercialEvidence(
  evidence: CommercialEvidence,
  tenantId: string,
  now = new Date()
): boolean {
  if (evidence.subject.tenantId !== tenantId) return false;
  if (evidence.status !== "authoritative" && evidence.status !== "approved") return false;
  if (evidence.validUntil !== undefined && Date.parse(evidence.validUntil) <= now.getTime()) return false;
  return true;
}

export function resolveCommercialEvidence(
  evidence: CommercialEvidence[],
  input: {
    tenantId: string;
    claim: CommercialClaim;
    subjectKey: string;
    now?: Date;
  }
): CommercialResolution {
  const usable = evidence.filter((item) => (
    item.claim === input.claim &&
    item.subject.subjectKey === input.subjectKey &&
    isUsableCommercialEvidence(item, input.tenantId, input.now)
  ));

  if (usable.length === 0) {
    return { outcome: "safe_fallback", reasonCodes: ["commercial_evidence_unavailable"] };
  }

  const highestRank = Math.max(...usable.map(evidenceRank));
  const strongest = usable.filter((item) => evidenceRank(item) === highestRank);
  const values = new Set(strongest.map(comparableValue));

  if (values.size > 1) {
    return {
      outcome: "handoff_to_human",
      evidence: strongest,
      reasonCodes: ["commercial_evidence_conflict"]
    };
  }

  return {
    outcome: "answer_known_fact",
    evidence: strongest,
    reasonCodes: ["commercial_evidence_resolved"]
  };
}

function evidenceRank(evidence: CommercialEvidence): number {
  if (evidence.claim === "customer_quote" || evidence.claim === "discount_offer") {
    return evidence.classification === "tenant_tool_result" ? 40 : 0;
  }

  switch (evidence.classification) {
    case "catalog_sku_fact":
      return 30;
    case "catalog_product_fact":
      return 20;
    case "tenant_tool_result":
      return 10;
    case "evaluation_required":
    case "human_required":
      return 0;
  }
}

function comparableValue(evidence: CommercialEvidence): string {
  return JSON.stringify({
    amount: evidence.value?.amount,
    currency: evidence.value?.currency,
    text: evidence.value?.text,
    constraints: evidence.constraints
  });
}
