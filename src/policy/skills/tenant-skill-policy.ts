import { z } from "zod";
import type { RuntimeContext } from "../../runtime/runtime-context.js";

const priceNegotiationPolicySchema = z.object({
  strategy: z.enum([
    "listed_price_only",
    "tool_authority",
    "business_evaluation",
    "fixed_price",
    "human_only"
  ]),
  targetIntent: z.string().min(1).optional(),
  alternativeIntent: z.string().min(1).optional(),
  subjectKeySlot: z.string().min(1).optional(),
  requiredSubject: z.boolean().default(true),
  resetAfterMinutes: z.number().int().positive().max(10_080).default(30)
}).strict();

const trustEvidenceSchema = z.object({
  id: z.string().min(1),
  category: z.enum(["authenticity", "after_sales", "qualification", "guarantee"]),
  claim: z.string().trim().min(1).max(300),
  productIds: z.array(z.string().min(1)).default([]),
  sourceId: z.string().min(1),
  status: z.literal("approved"),
  verifiedAt: z.string().datetime(),
  validUntil: z.string().datetime().optional()
}).strict();

const trustBuildingPolicySchema = z.object({
  productIdSlot: z.string().min(1).optional(),
  evidence: z.array(trustEvidenceSchema).max(100).default([])
}).strict();

const conversationSkillPoliciesSchema = z.object({
  priceNegotiation: priceNegotiationPolicySchema.optional(),
  trustBuilding: trustBuildingPolicySchema.optional()
}).strict();

export type PriceNegotiationPolicy = z.infer<typeof priceNegotiationPolicySchema>;
export type TrustEvidence = z.infer<typeof trustEvidenceSchema>;
export type TrustBuildingPolicy = z.infer<typeof trustBuildingPolicySchema>;

export function getConversationSkillPolicies(settings: Record<string, unknown>): {
  priceNegotiation?: PriceNegotiationPolicy | undefined;
  trustBuilding?: TrustBuildingPolicy | undefined;
} {
  const parsed = conversationSkillPoliciesSchema.safeParse(settings.conversationSkillPolicies);
  return parsed.success ? parsed.data : {};
}

export function readConfiguredSlot(context: RuntimeContext, slotName: string | undefined): string | undefined {
  if (slotName === undefined) return undefined;
  const value = context.session.activeFlow?.slots[slotName] ?? context.session.slots[slotName];
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const result = String(value).trim();
  return result.length > 0 ? result : undefined;
}

export function classifyTrustQuestion(message: string): TrustEvidence["category"] | undefined {
  const categories = new Set<TrustEvidence["category"]>();

  if (/正品|真假|来源|原装/.test(message)) categories.add("authenticity");
  if (/售后|保修|退换|退款/.test(message)) categories.add("after_sales");
  if (/资质|认证|许可证|授权/.test(message)) categories.add("qualification");
  if (/保证|担保|承诺/.test(message)) categories.add("guarantee");

  return categories.size === 1 ? [...categories][0] : undefined;
}

export function selectTrustEvidence(
  policy: TrustBuildingPolicy | undefined,
  input: {
    category: TrustEvidence["category"];
    productId?: string;
    now?: Date;
  }
): TrustEvidence[] {
  if (policy === undefined) return [];
  const now = (input.now ?? new Date()).getTime();

  return policy.evidence.filter((evidence) => {
    if (evidence.category !== input.category) return false;
    if (evidence.validUntil !== undefined && Date.parse(evidence.validUntil) <= now) return false;
    if (evidence.productIds.length === 0) return true;
    return input.productId !== undefined && evidence.productIds.includes(input.productId);
  });
}
