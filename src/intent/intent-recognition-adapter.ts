import type { RuntimeContext } from "../runtime/runtime-context.js";

export type ReplyHint = {
  text: string;
  slot: string;
};

export type IntentRecognitionCandidate = {
  intent: string;
  confidence: number;
  data?: Record<string, unknown>;
  replyHint?: ReplyHint;
};

export type IntentRecognitionResult = IntentRecognitionCandidate & {
  candidates?: IntentRecognitionCandidate[];
  source?: "llm" | "rule" | "fallback";
};

export interface IntentRecognitionAdapter {
  recognize(text: string, context?: RuntimeContext): Promise<IntentRecognitionResult | undefined>;
}
