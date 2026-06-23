import type { SlotExtractor } from "./slot-extractor.js";

export type LlmSlotProvider = (text: string, requiredSlots: string[]) => Promise<Record<string, unknown>>;

export class LLMExtractor implements SlotExtractor {
  public constructor(private readonly provider?: LlmSlotProvider) {}

  public async extract(text: string, requiredSlots: string[]): Promise<Record<string, unknown>> {
    if (this.provider === undefined) {
      return {};
    }

    return this.provider(text, requiredSlots);
  }
}
