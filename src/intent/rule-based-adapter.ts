import type {
  IntentRecognitionAdapter,
  IntentRecognitionCandidate,
  IntentRecognitionResult
} from "./intent-recognition-adapter.js";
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
    const candidates: IntentRecognitionCandidate[] = [];

    for (const intent of this.intents) {
      const score = scoreIntent(normalizedText, intent);
      if (score <= 0) continue;
      candidates.push({ intent: intent.intentCode, confidence: Math.min(0.95, score) });
    }

    const allowedCandidates = candidates
      .filter((candidate) => this.allowedIntents === undefined || this.allowedIntents.has(candidate.intent))
      .sort((left, right) => right.confidence - left.confidence);

    const best = allowedCandidates[0];
    if (best === undefined) return undefined;
    return { ...best, candidates: allowedCandidates, source: "rule" };
  }
}

function scoreIntent(normalizedText: string, intent: RuleIntentDefinition): number {
  const keywords = [...intent.keywords, ...intent.examples, intent.name]
    .map(normalizeText)
    .filter((value) => value.length > 0);
  let keywordScore = 0;

  for (const keyword of keywords) {
    if (normalizedText === keyword) keywordScore = Math.max(keywordScore, 0.95);
    else if (normalizedText.includes(keyword) || keyword.includes(normalizedText)) {
      keywordScore = Math.max(keywordScore, keyword.length >= 2 ? 0.9 : 0);
    } else if (longestCommonSubstringLength(normalizedText, keyword) >= 4) {
      keywordScore = Math.max(keywordScore, 0.75);
    }
  }

  if (keywordScore > 0) return keywordScore;

  const descriptionWords = tokenize(intent.description);
  const inputWords = tokenize(normalizedText);
  const overlap = inputWords.filter((word) => descriptionWords.includes(word)).length;
  return overlap >= 2 ? 0.65 : 0;
}

function longestCommonSubstringLength(left: string, right: string): number {
  const previous = new Array(right.length + 1).fill(0) as number[];
  const current = new Array(right.length + 1).fill(0) as number[];
  let best = 0;

  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      const length = left.charAt(i - 1) === right.charAt(j - 1) ? (previous[j - 1] ?? 0) + 1 : 0;
      current[j] = length;
      if (length > best) best = length;
    }

    previous.splice(0, previous.length, ...current);
    current.fill(0);
  }

  return best;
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
