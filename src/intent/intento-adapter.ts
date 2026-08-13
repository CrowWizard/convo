import { Intento, type IntentDefinition, type IntentoConfig } from "./intento.js";
import type { RuntimeContext } from "../runtime/runtime-context.js";
import type { IntentRecognitionAdapter, IntentRecognitionCandidate, IntentRecognitionResult } from "./intent-recognition-adapter.js";
import { RuleBasedIntentRecognitionAdapter } from "./rule-based-adapter.js";

export type IntentoAdapterConfig = {
  projectDescription: string;
  intents: IntentDefinition[];
  model: string;
  baseURL?: string;
  apiKey?: string;
  temperature?: number;
  maxAttempts?: number;
  queryExpansion?: boolean;
};

export class IntentoAdapter implements IntentRecognitionAdapter {
  private readonly intento: Intento;
  private readonly ruleAdapter: RuleBasedIntentRecognitionAdapter;

  public constructor(config: IntentoAdapterConfig) {
    const intentoConfig: IntentoConfig = {
      projectDescription: config.projectDescription,
      intents: config.intents,
      model: config.model,
    };

    if (config.baseURL !== undefined && config.baseURL.length > 0) {
      intentoConfig.baseURL = config.baseURL;
    }

    if (config.apiKey !== undefined && config.apiKey.length > 0) {
      intentoConfig.apiKey = config.apiKey;
    }

    if (config.temperature !== undefined) {
      intentoConfig.temperature = config.temperature;
    }

    if (config.maxAttempts !== undefined) {
      intentoConfig.maxAttempts = config.maxAttempts;
    }

    if (config.queryExpansion === true) {
      intentoConfig.features = { queryExpansion: true };
    }

    this.intento = new Intento(intentoConfig);
    this.ruleAdapter = new RuleBasedIntentRecognitionAdapter(config.intents);
  }

  public async recognize(text: string, context?: RuntimeContext): Promise<IntentRecognitionResult | undefined> {
    try {
      const ruleResult = await this.ruleAdapter.recognize(text);
      const currentSlots = context === undefined
        ? undefined
        : safeIntentSlots(context);
      const result = await this.intento.recognize(text, currentSlots);

      if (!result.success || !result.output) {
        console.log("[IntentoAdapter] recognize 失败:", result.error ?? "无输出");
        return ruleResult !== undefined && ruleResult.confidence >= 0.95
          ? {...ruleResult, source: "fallback"}
          : undefined;
      }

      if (result.output.code === "intent-recognized") {
        console.log(`[IntentoAdapter] 识别到意图: ${result.output.output.intent_code}`);
        const recognitionResult: IntentRecognitionResult = {
          intent: result.output.output.intent_code,
          confidence: 1.0,
          data: result.output.output.data,
          source: "llm"
        };

        if (result.output.output.reply_hint !== undefined && result.output.output.reply_hint_slot !== undefined) {
          recognitionResult.replyHint = {
            text: result.output.output.reply_hint,
            slot: result.output.output.reply_hint_slot
          };
        }

        return mergeIntentoAndRuleResults(recognitionResult, ruleResult);
      }

      console.log("[IntentoAdapter] 输出 code:", result.output.code);
      return undefined;
    } catch (error) {
      console.error("[IntentoAdapter] recognize 异常:", error);
      return undefined;
    }
  }
}

function safeIntentSlots(context: RuntimeContext): Record<string, unknown> {
  const merged = { ...context.session.slots, ...context.session.activeFlow?.slots };
  const sensitive = new Set(["service_address", "contact_info", "email", "phone", "orderId"]);
  return Object.fromEntries(Object.entries(merged).map(([key, value]) => [key, sensitive.has(key) ? "[已记录]" : value]));
}

function mergeIntentoAndRuleResults(
  intentoResult: IntentRecognitionResult,
  ruleResult: IntentRecognitionResult | undefined
): IntentRecognitionResult {
  if (ruleResult === undefined) return intentoResult;

  const preferredRuleCandidate = selectPreferredRuleCandidate(intentoResult, ruleResult);
  const primary = preferredRuleCandidate ?? intentoResult;
  const candidates = mergeCandidates(primary, intentoResult, ruleResult);
  const result: IntentRecognitionResult = {
    intent: primary.intent,
    confidence: primary.confidence,
    candidates,
    source: preferredRuleCandidate === undefined ? "llm" : "rule"
  };
  const data = Object.keys(primary.data ?? {}).length > 0 ? primary.data : intentoResult.data;

  if (data !== undefined) {
    result.data = data;
  }

  if (intentoResult.replyHint !== undefined) {
    result.replyHint = intentoResult.replyHint;
  }

  return result;
}

function selectPreferredRuleCandidate(
  intentoResult: IntentRecognitionResult,
  ruleResult: IntentRecognitionResult
): IntentRecognitionCandidate | undefined {
  return (ruleResult.candidates ?? [ruleResult]).find((candidate) =>
    candidate.intent !== intentoResult.intent &&
    candidate.confidence >= 0.9 &&
    isMoreSpecificIntent(candidate.intent, intentoResult.intent)
  );
}

function isMoreSpecificIntent(ruleIntent: string, intentoIntent: string): boolean {
  if (intentoIntent !== "service_inquiry") return false;
  return ["service_price_inquiry", "service_discount_inquiry", "service_guarantee_inquiry"].includes(ruleIntent);
}

function mergeCandidates(
  primary: IntentRecognitionResult,
  intentoResult: IntentRecognitionResult,
  ruleResult: IntentRecognitionResult
): IntentRecognitionCandidate[] {
  const candidates = new Map<string, IntentRecognitionCandidate>();

  for (const candidate of [...(ruleResult.candidates ?? [ruleResult]), intentoResult]) {
    const existing = candidates.get(candidate.intent);
    if (existing === undefined || candidate.confidence > existing.confidence) {
      const nextCandidate: IntentRecognitionCandidate = {
        intent: candidate.intent,
        confidence: candidate.confidence
      };

      if (candidate.data !== undefined) {
        nextCandidate.data = candidate.data;
      }

      if (candidate.replyHint !== undefined) {
        nextCandidate.replyHint = candidate.replyHint;
      }

      candidates.set(candidate.intent, nextCandidate);
    }
  }

  const primaryCandidate = candidates.get(primary.intent) ?? primary;
  candidates.delete(primary.intent);
  return [primaryCandidate, ...[...candidates.values()].sort((left, right) => right.confidence - left.confidence)];
}
