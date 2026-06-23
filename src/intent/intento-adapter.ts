import { Intento, type IntentDefinition, type IntentoConfig } from "./intento.js";
import type { RuntimeContext } from "../runtime/runtime-context.js";
import type { IntentRecognitionAdapter, IntentRecognitionResult } from "./intent-recognition-adapter.js";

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
  }

  public async recognize(text: string, _context?: RuntimeContext): Promise<IntentRecognitionResult | undefined> {
    try {
      const result = await this.intento.recognize(text);

      if (!result.success || !result.output) {
        console.log("[IntentoAdapter] recognize 失败:", result.error ?? "无输出");
        return undefined;
      }

      if (result.output.code === "intent-recognized") {
        console.log(`[IntentoAdapter] 识别到意图: ${result.output.output.intent_code}, data:`, result.output.output.data);
        const recognitionResult: IntentRecognitionResult = {
          intent: result.output.output.intent_code,
          confidence: 1.0,
          data: result.output.output.data,
        };

        if (result.output.output.reply_hint !== undefined) {
          recognitionResult.replyHint = result.output.output.reply_hint;
        }

        return recognitionResult;
      }

      console.log("[IntentoAdapter] 输出 code:", result.output.code);
      return undefined;
    } catch (error) {
      console.error("[IntentoAdapter] recognize 异常:", error);
      return undefined;
    }
  }
}
