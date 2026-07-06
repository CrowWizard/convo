import type { RuntimeContext } from "../runtime/runtime-context.js";

export type IntentRecognitionCandidate = {
  intent: string;
  confidence: number;
  data?: Record<string, unknown>;
  replyHint?: string;
};

export type IntentRecognitionResult = IntentRecognitionCandidate & {
  candidates?: IntentRecognitionCandidate[];
};

export interface IntentRecognitionAdapter {
  recognize(text: string, context?: RuntimeContext): Promise<IntentRecognitionResult | undefined>;
}
