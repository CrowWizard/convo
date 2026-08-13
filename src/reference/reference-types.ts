import { z } from "zod";
import type { ProductAttributeLocator } from "./product-attribute-spec.js";

export const referenceKindSchema = z.enum(["product", "sku", "address", "time", "order", "contact", "service", "custom"]);
export type ReferenceKind = z.infer<typeof referenceKindSchema>;

export const referenceSensitivitySchema = z.enum(["low", "medium", "high"]);
export type ReferenceSensitivity = z.infer<typeof referenceSensitivitySchema>;

export const referenceEntitySchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  kind: referenceKindSchema,
  stableKey: z.string().min(1).optional(),
  display: z.string().min(1),
  attributes: z.record(z.unknown()).optional(),
  locatorAttributes: z.record(z.unknown()).optional(),
  source: z.object({
    origin: z.enum(["user", "tool", "reply", "flow"]),
    toolName: z.string().min(1).optional(),
    slotName: z.string().min(1).optional(),
    flowName: z.string().min(1).optional(),
    turnId: z.string().min(1).optional()
  }),
  sensitivity: referenceSensitivitySchema,
  createdAt: z.string().datetime(),
  lastMentionedAt: z.string().datetime()
});
export type ReferenceEntity = z.infer<typeof referenceEntitySchema>;

export const referencePresentationBatchSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["product", "custom"]),
  entityIds: z.array(z.string().min(1)).max(20),
  createdAt: z.string().datetime()
});
export type ReferencePresentationBatch = z.infer<typeof referencePresentationBatchSchema>;

export const referenceStateSchema = z.object({
  version: z.literal(1),
  sequence: z.number().int().nonnegative(),
  entities: z.array(referenceEntitySchema).max(50),
  presentationBatches: z.array(referencePresentationBatchSchema).max(5),
  focus: z.object({ entityId: z.string().min(1), kind: referenceKindSchema }).optional()
});
export type ReferenceState = z.infer<typeof referenceStateSchema>;

export type ProductAttributeSpec = {
  key: string;
  aliases: string[];
  filterable: boolean;
  displayable: boolean;
  valueType: "text" | "number" | "boolean" | "enum";
};

export type ProductAnswerField = "name" | "spec" | "price" | "stock" | "material" | "color" | "size";
export type ProductReferenceRequest = {
  productId: string;
  locatedBy: { type: "ordinal" | "focus" } | { type: "attribute"; locator: ProductAttributeLocator };
  requestedFields: ProductAnswerField[];
};

export type ReferenceResolution = {
  status: "resolved" | "ambiguous" | "blocked" | "unresolved";
  entity?: ReferenceEntity;
  slotName?: string;
  reason?: string;
  productRequest?: ProductReferenceRequest;
};

export function createReferenceState(): ReferenceState {
  return { version: 1, sequence: 0, entities: [], presentationBatches: [] };
}
