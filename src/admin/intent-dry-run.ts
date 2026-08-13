import type {IntentRecognitionResult} from "../intent/intent-recognition-adapter.js";

export interface IntentDryRunService {
  recognize(tenantId: string, text: string): Promise<IntentRecognitionResult | undefined>;
}

export class RuntimeIntentDryRunService implements IntentDryRunService {
  public constructor(
    private readonly resolver: {
      recognizeIntent(tenantId: string, text: string): Promise<IntentRecognitionResult | undefined>;
    }
  ) {}

  public recognize(tenantId: string, text: string): Promise<IntentRecognitionResult | undefined> {
    return this.resolver.recognizeIntent(tenantId, text);
  }
}
