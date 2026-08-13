import type { ReferenceKind, ReferenceSensitivity } from "./reference-types.js";

export type SlotReferenceSpec = {
  kind: ReferenceKind;
  sensitivity: ReferenceSensitivity;
};

export const slotReferenceSpecs: Record<string, SlotReferenceSpec> = {
  product_id: { kind: "product", sensitivity: "low" },
  sku_id: { kind: "sku", sensitivity: "medium" },
  service_address: { kind: "address", sensitivity: "high" },
  expected_visit_time: { kind: "time", sensitivity: "medium" },
  orderId: { kind: "order", sensitivity: "medium" },
  contact_info: { kind: "contact", sensitivity: "high" },
  service_need: { kind: "service", sensitivity: "low" }
};
