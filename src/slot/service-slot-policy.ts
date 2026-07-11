import type { ReplyHint } from "../intent/intent-recognition-adapter.js";

export const SERVICE_APPOINTMENT_CONFIRMATION_SLOT = "appointment_confirmation";
export const SENSITIVE_SERVICE_SLOTS = new Set(["service_address", "contact_info"]);

const SERVICE_SLOT_TERMS: Record<string, RegExp> = {
  service_need: /(服务|需求|问题|虫害|鼠|蟑螂|蚊|蝇|维修|处理)/,
  service_region: /(地区|区域|城市|区县|城区|范围|哪里|哪儿)/,
  appointment_confirmation: /(预约|上门|安排|登记|确认|继续)/,
  service_address: /(详细地址|服务地址|上门地址|具体地址|位置|门牌)/,
  place_type: /(场所|住宅|餐饮店|办公室|仓库|店铺|类型)/,
  area_size: /(面积|平方|平米|规模|多大)/,
  expected_visit_time: /(时间|日期|哪天|几点|上午|下午|晚上)/,
  contact_info: /(联系|电话|手机|微信|号码)/
};

export function isSensitiveServiceSlot(slotName: string): boolean {
  return SENSITIVE_SERVICE_SLOTS.has(slotName);
}

export function isSafeReplyHint(replyHint: ReplyHint | undefined, currentSlot: string): boolean {
  if (replyHint === undefined || replyHint.slot !== currentSlot) return false;
  const currentTerms = SERVICE_SLOT_TERMS[currentSlot];

  if (currentTerms === undefined) return true;
  if (!currentTerms.test(replyHint.text)) return false;

  return Object.entries(SERVICE_SLOT_TERMS).every(([slotName, terms]) =>
    slotName === currentSlot || !terms.test(replyHint.text)
  );
}
