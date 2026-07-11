import type { SlotExtractor } from "./slot-extractor.js";
import { SlotValidator, type SlotValidationResult } from "./slot-validator.js";
import { isSensitiveServiceSlot, SERVICE_APPOINTMENT_CONFIRMATION_SLOT } from "./service-slot-policy.js";

export class SlotManager {
  public constructor(
    private readonly extractors: SlotExtractor[] = [],
    private readonly validator = new SlotValidator()
  ) {}

  public async extractSlots(
    text: string,
    requiredSlots: string[],
    currentSlot?: string | undefined
  ): Promise<Record<string, unknown>> {
    const merged: Record<string, unknown> = extractBuiltInChineseSlots(text, requiredSlots, currentSlot);

    for (const extractor of this.extractors) {
      const extracted = await extractor.extract(text, requiredSlots);
      this.mergeSlots(merged, extracted);
    }

    for (const slotName of Object.keys(merged)) {
      if (isSensitiveServiceSlot(slotName) && currentSlot !== slotName) delete merged[slotName];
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

function extractBuiltInChineseSlots(
  text: string,
  requiredSlots: string[],
  currentSlot?: string | undefined
): Record<string, unknown> {
  const slots = new Set(requiredSlots);
  const normalized = text.trim();
  const extracted: Record<string, unknown> = {};

  if (slots.has("service_need")) {
    const serviceNeed = extractServiceNeed(normalized);
    if (serviceNeed !== undefined) extracted.service_need = serviceNeed;
  }

  if (slots.has("service_region")) {
    const region = extractServiceRegion(normalized);
    if (region !== undefined) extracted.service_region = region;
  }

  if (slots.has("service_address") && isSensitiveServiceSlotAllowed("service_address", currentSlot)) {
    const address = extractServiceAddress(normalized);
    if (address !== undefined) extracted.service_address = address;
  }

  if (slots.has(SERVICE_APPOINTMENT_CONFIRMATION_SLOT)) {
    const confirmation = extractAppointmentConfirmation(normalized, currentSlot);
    if (confirmation !== undefined) extracted[SERVICE_APPOINTMENT_CONFIRMATION_SLOT] = confirmation;
  }

  if (slots.has("place_type")) {
    const placeType = extractPlaceType(normalized);
    if (placeType !== undefined) extracted.place_type = placeType;
  }

  if (slots.has("area_size")) {
    const areaSize = extractAreaSize(normalized, currentSlot === "area_size");
    if (areaSize !== undefined) extracted.area_size = areaSize;
  }

  if (slots.has("expected_visit_time")) {
    const expectedVisitTime = extractExpectedVisitTime(normalized);
    if (expectedVisitTime !== undefined) extracted.expected_visit_time = expectedVisitTime;
  }

  if (slots.has("contact_info") && isSensitiveServiceSlotAllowed("contact_info", currentSlot)) {
    const contactInfo = extractContactInfo(normalized);
    if (contactInfo !== undefined) extracted.contact_info = contactInfo;
  }

  return extracted;
}

function isSensitiveServiceSlotAllowed(slotName: string, currentSlot?: string): boolean {
  return !isSensitiveServiceSlot(slotName) || currentSlot === slotName;
}

function extractAppointmentConfirmation(text: string, currentSlot?: string): boolean | undefined {
  if (currentSlot !== SERVICE_APPOINTMENT_CONFIRMATION_SLOT) return undefined;
  const normalized = text.replace(/[\s，。！？!?、,.]/g, "");
  if (/^(?:不|暂不|不用|不要|取消|否|先不)(?:预约|安排|登记|上门|继续)?$/.test(normalized)) return false;
  if (/^(?:(?:是|好|好的|可以|行|确认|需要|要|预约|继续|安排|登记|上门|没问题))+$/u.test(normalized)) return true;
  return undefined;
}

function extractServiceNeed(text: string): string | undefined {
  const needs = [
    [/(灭鼠|老鼠|鼠害|抓鼠|除鼠)/, "灭鼠"],
    [/(灭蟑螂|蟑螂|小强)/, "灭蟑螂"],
    [/(灭蚊|蚊子|蚊虫)/, "灭蚊"],
    [/(灭蝇|苍蝇|蝇虫)/, "灭蝇"],
    [/(白蚁)/, "白蚁防治"],
    [/(除虫|杀虫|病虫防治)/, "病虫防治"]
  ] as const;
  const matched = needs.filter(([pattern]) => pattern.test(text)).map(([, label]) => label);
  return matched.length > 0 ? Array.from(new Set(matched)).join("、") : undefined;
}

function extractServiceAddress(text: string): string | undefined {
  if (/^(公司|办公室|餐饮店|饭店|餐厅|住宅|家里|仓库|店铺|商铺)$/.test(text)) return undefined;
  if (/^\d+(?:\.\d+)?\s*(?:平|平方|平方米|㎡|m2)$/i.test(text)) return undefined;
  if (/^(?:微信|手机|电话|联系方式)[:：\s]?.+/i.test(text)) return undefined;
  if (/(?:路|街|弄|号|楼|层|室|栋|幢|园区|广场|大厦|金融谷|中心|公司|店|铺|仓库|餐厅|饭店|小区|村|镇)/.test(text)) {
    return cleanSlotText(text);
  }
  return undefined;
}

function extractServiceRegion(text: string): string | undefined {
  const municipality = /(北京|上海|天津|重庆)(?:市)?/.exec(text);
  if (municipality !== null) {
    const district = /(浦东新区|滨海新区|[\u4e00-\u9fa5]{2,4}(?:区|县))/.exec(text.slice(municipality.index + municipality[0].length));
    if (district !== null && !district[0].endsWith("小区")) return `${municipality[0]}${district[0]}`;
    return municipality[0];
  }

  const region = /([\u4e00-\u9fa5]{2,8}(?:市|区|县))/.exec(text);
  if (region !== null) return region[1];

  const commonCity = /(昆山|苏州|杭州|嘉兴|南通|无锡|宁波)/.exec(text);
  return commonCity?.[1];
}

function extractPlaceType(text: string): string | undefined {
  const patterns = [
    [/(公司|办公室|写字楼|办公楼)/, "公司"],
    [/(餐饮店|饭店|餐厅|后厨)/, "餐饮店"],
    [/(住宅|我家|家里|家中|家里面|厨房|住家|居民楼|小区|公寓)/, "住宅"],
    [/(仓库|库房)/, "仓库"],
    [/(店铺|商铺|门店)/, "店铺"]
  ] as const;
  return patterns.find(([pattern]) => pattern.test(text))?.[1];
}

function extractAreaSize(text: string, allowBareNumber: boolean): string | undefined {
  const match = /(\d+(?:\.\d+)?)\s*(平米|平方米|平方|平|㎡|m2)/i.exec(text);
  if (match !== null) return `${match[1]}平方米`;

  if (!allowBareNumber) return undefined;
  const bareNumber = /^\s*(\d+(?:\.\d+)?)\s*$/.exec(text);
  return bareNumber === null ? undefined : `${bareNumber[1]}平方米`;
}

function extractExpectedVisitTime(text: string): string | undefined {
  const match = /(今天|明天|后天|周[一二三四五六日天]|星期[一二三四五六日天]|\d{1,2}[月/-]\d{1,2}[日号]?|上午|下午|晚上|中午|\d{1,2}\s*[点:：时](?:\d{1,2}分?)?)/.exec(text);
  return match === null ? undefined : cleanSlotText(text);
}

function extractContactInfo(text: string): string | undefined {
  const phone = /1[3-9]\d{9}/.exec(text);
  if (phone !== null) return phone[0];
  const contact = /(?:微信|微信名|电话|手机|联系方式)[:：\s]*([^，。！？!?、\s]+(?:\s*[^，。！？!?、\s]+)?)/i.exec(text);
  return contact === null ? undefined : cleanSlotText(contact[0]);
}

function cleanSlotText(text: string): string {
  return text.trim().replace(/[。！？!?，,、]+$/g, "");
}
