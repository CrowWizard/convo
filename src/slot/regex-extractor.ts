import type { SlotExtractor } from "./slot-extractor.js";

const EXTRACTORS: Record<string, (text: string) => unknown> = {
  orderId: extractOrderId,
  email: extractEmail,
  phone: extractPhone,
  amount: extractAmount
};

export class RegexExtractor implements SlotExtractor {
  public async extract(text: string, requiredSlots: string[]): Promise<Record<string, unknown>> {
    const result: Record<string, unknown> = {};

    for (const slotName of requiredSlots) {
      const value = EXTRACTORS[slotName]?.(text);
      if (value !== undefined) result[slotName] = value;
    }

    return result;
  }
}

function extractOrderId(text: string): string | undefined {
  return /(?:订单(?:号|编号)?|order(?:\s*id)?)\s*[:：#]?\s*([a-z0-9][a-z0-9_-]{2,})/i.exec(text)?.[1];
}

function extractEmail(text: string): string | undefined {
  return /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+/i
    .exec(text)?.[0];
}

function extractPhone(text: string): string | undefined {
  const mobile = /(?<!\d)1[3-9]\d{9}(?!\d)/.exec(text)?.[0];
  if (mobile !== undefined) return mobile;
  return /(?<!\d)(?:\+?86[-\s]?)?0\d{2,3}[-\s]?\d{7,8}(?!\d)/.exec(text)?.[0]?.replace(/[\s-]/g, "");
}

function extractAmount(text: string): number | undefined {
  const prefixed = /(?:金额|价格|费用|合计|共计)\s*[:：]?\s*(?:¥|￥|RMB\s*)?(\d+(?:\.\d{1,2})?)/i.exec(text)?.[1];
  const suffixed = /(?:¥|￥|RMB\s*)(\d+(?:\.\d{1,2})?)|(?<!\d)(\d+(?:\.\d{1,2})?)\s*元(?!\d)/i.exec(text);
  const value = prefixed ?? suffixed?.[1] ?? suffixed?.[2];
  if (value === undefined) return undefined;
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : undefined;
}
