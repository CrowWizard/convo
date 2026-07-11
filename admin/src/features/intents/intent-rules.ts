import type { IntentRouting } from "../../lib/endpoints";

export function appendIntentRule(
  rules: IntentRouting["rules"],
  createId: () => string = createIntentRuleId
): IntentRouting["rules"] {
  return [
    ...rules,
    { id: createId(), intent: "", adapter: "intento", examples: [], replyHint: undefined }
  ];
}

function createIntentRuleId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
