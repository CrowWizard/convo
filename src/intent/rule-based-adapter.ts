import type { IntentRecognitionAdapter, IntentRecognitionResult } from "./intent-recognition-adapter.js";
import type { IntentDefinition } from "./intento-types.js";

type RuleIntentDefinition = Pick<IntentDefinition, "intentCode" | "name" | "description" | "keywords" | "examples">;

export class RuleBasedIntentRecognitionAdapter implements IntentRecognitionAdapter {
  private readonly allowedIntents: ReadonlySet<string> | undefined;
  private readonly intents: RuleIntentDefinition[];

  public constructor(intentsOrAllowedIntents?: Iterable<string> | RuleIntentDefinition[]) {
    const values = intentsOrAllowedIntents === undefined ? undefined : [...intentsOrAllowedIntents];
    const first = values?.[0];

    if (isRuleIntentDefinition(first)) {
      this.intents = (values as RuleIntentDefinition[]).filter((intent) => intent.intentCode.length > 0);
      this.allowedIntents = new Set(this.intents.map((intent) => intent.intentCode));
      return;
    }

    this.intents = [];
    const allowed = values === undefined ? undefined : (values as string[]).filter((intent) => intent.length > 0);
    this.allowedIntents = allowed === undefined ? undefined : new Set(allowed);
  }

  public async recognize(text: string): Promise<IntentRecognitionResult | undefined> {
    if (this.intents.length > 0) return this.recognizeFromDefinitions(text);

    return undefined;
  }

  private recognizeFromDefinitions(text: string): IntentRecognitionResult | undefined {
    const normalizedText = normalizeText(text);
    let best: { intent: RuleIntentDefinition; score: number } | undefined;

    for (const intent of this.intents) {
      const score = scoreIntent(normalizedText, intent);
      if (score <= 0) continue;
      if (best === undefined || score > best.score) best = { intent, score };
    }

    if (best === undefined) return undefined;
    return this.allow({ intent: best.intent.intentCode, confidence: Math.min(0.95, best.score) });
  }

  private allow(result: IntentRecognitionResult): IntentRecognitionResult | undefined {
    if (this.allowedIntents === undefined || this.allowedIntents.has(result.intent)) {
      return result;
    }

    return undefined;
  }
}

function scoreIntent(normalizedText: string, intent: RuleIntentDefinition): number {
  const keywords = [...intent.keywords, ...intent.examples, intent.name]
    .map(normalizeText)
    .filter((value) => value.length > 0);

  for (const keyword of keywords) {
    if (normalizedText === keyword) return 0.95;
    if (normalizedText.includes(keyword) || keyword.includes(normalizedText)) return keyword.length >= 2 ? 0.9 : 0;
  }

  const descriptionWords = tokenize(intent.description);
  const inputWords = tokenize(normalizedText);
  const overlap = inputWords.filter((word) => descriptionWords.includes(word)).length;
  return overlap >= 2 ? 0.65 : 0;
}

function tokenize(text: string): string[] {
  const normalized = normalizeText(text);
  const words = normalized.match(/[a-z0-9]+|[\u4e00-\u9fa5]{2,}/g) ?? [];
  return [...new Set(words)];
}

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[\s，。！？!?、,.；;：:（）()【】\[\]"'“”‘’]/g, "").trim();
}

function isRuleIntentDefinition(value: unknown): value is RuleIntentDefinition {
  return typeof value === "object" && value !== null && "intentCode" in value && "keywords" in value;
}
