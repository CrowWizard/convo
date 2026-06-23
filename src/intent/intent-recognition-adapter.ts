import type { RuntimeContext } from "../runtime/runtime-context.js";

export type IntentRecognitionResult = {
  intent: string;
  confidence: number;
  data?: Record<string, unknown>;
  replyHint?: string;
};

export interface IntentRecognitionAdapter {
  recognize(text: string, context?: RuntimeContext): Promise<IntentRecognitionResult | undefined>;
}
