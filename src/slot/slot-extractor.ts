export interface SlotExtractor {
  extract(text: string, requiredSlots: string[]): Promise<Record<string, unknown>>;
}
