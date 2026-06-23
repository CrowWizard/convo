import type { SlotExtractor } from "./slot-extractor.js";
import { SlotValidator, type SlotValidationResult } from "./slot-validator.js";

export class SlotManager {
  public constructor(
    private readonly extractors: SlotExtractor[] = [],
    private readonly validator = new SlotValidator()
  ) {}

  public async extractSlots(text: string, requiredSlots: string[]): Promise<Record<string, unknown>> {
    const merged: Record<string, unknown> = {};

    for (const extractor of this.extractors) {
      const extracted = await extractor.extract(text, requiredSlots);
      this.mergeSlots(merged, extracted);
    }

    return merged;
  }

  public mergeSlots(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
    for (const [key, value] of Object.entries(source)) {
      if (value !== undefined && value !== null) {
        target[key] = value;
      }
    }

    return target;
  }

  public validateSlots(slots: Record<string, unknown>): SlotValidationResult {
    return this.validator.validate(slots);
  }

  public missingSlots(requiredSlots: string[], slots: Record<string, unknown>): string[] {
    return requiredSlots.filter((slot) => slots[slot] === undefined || slots[slot] === null);
  }

  public nextPrompt(requiredSlots: string[], slots: Record<string, unknown>, prompts: Record<string, string>): string | undefined {
    const nextSlot = this.missingSlots(requiredSlots, slots)[0];

    if (nextSlot === undefined) {
      return undefined;
    }

    return prompts[nextSlot] ?? `请提供 ${nextSlot}。`;
  }
}
