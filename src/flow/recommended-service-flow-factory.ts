import { flowDefinitionSchema, type FlowDefinition, type FlowStateDefinition } from "./flow-types.js";

const SLOT_ORDER = [
  "service_need",
  "service_region",
  "appointment_confirmation",
  "service_address",
  "place_type",
  "area_size",
  "expected_visit_time",
  "contact_info"
] as const;

const SENSITIVE_SLOTS = new Set<ServiceSlot>(["service_address", "contact_info", "appointment_confirmation"]);
const PRICE_SLOTS = new Set<ServiceSlot>(["service_need", "service_region", "place_type", "area_size"]);
const BUSINESS_CONTEXT_LIMIT = 160;

type ServiceSlot = typeof SLOT_ORDER[number];

export type RecommendedServiceProduct = {
  category: string;
  serviceFields: unknown;
};

export type RecommendedServiceFlowSource = {
  businessContextSummary: string;
  categories: string[];
  serviceFields: ServiceSlot[];
};

export type RecommendedServiceFlowFactoryResult = {
  flows: FlowDefinition[];
  source: RecommendedServiceFlowSource;
  warnings: string[];
};

const FIELD_ALIASES: Record<string, ServiceSlot> = {
  service_need: "service_need",
  "服务需求": "service_need",
  "服务项目": "service_need",
  "问题描述": "service_need",
  service_region: "service_region",
  region: "service_region",
  "服务区域": "service_region",
  "所在地区": "service_region",
  "城市区县": "service_region",
  service_address: "service_address",
  address: "service_address",
  "服务地址": "service_address",
  "详细地址": "service_address",
  place_type: "place_type",
  "场所类型": "place_type",
  area_size: "area_size",
  "面积": "area_size",
  "服务面积": "area_size",
  expected_visit_time: "expected_visit_time",
  "期望上门时间": "expected_visit_time",
  "预约时间": "expected_visit_time",
  "上门时间": "expected_visit_time",
  contact_info: "contact_info",
  "联系方式": "contact_info",
  "联系电话": "contact_info"
};

const SLOT_PROMPTS: Record<ServiceSlot, string> = {
  service_need: "请描述您需要的服务或遇到的问题。",
  service_region: "请提供所在城市或区县，以便根据商品资料查询服务信息。",
  appointment_confirmation: "已根据商品资料查询相关服务，但具体覆盖范围仍需确认。是否继续登记预约？",
  service_address: "请提供详细服务地址，仅用于登记本次上门需求。",
  place_type: "请说明服务场所类型。",
  area_size: "请提供大致面积或规模。",
  expected_visit_time: "请提供期望的上门日期或时间段。",
  contact_info: "请提供便于确认本次预约的联系方式。"
};

export function createRecommendedServiceFlows(input: {
  businessContext: unknown;
  products: RecommendedServiceProduct[];
}): RecommendedServiceFlowFactoryResult {
  const warnings: string[] = [];
  const categories = uniqueStrings(input.products.map((product) => product.category));
  const serviceFields = collectServiceFields(input.products, warnings);
  const businessContextSummary = summarizeBusinessContext(input.businessContext);
  if (input.products.length === 0) warnings.push("当前租户没有有效服务商品，已生成通用服务草稿。");
  if (serviceFields.length === 0) warnings.push("服务商品未配置可识别的 serviceFields，已使用最小收集字段。");
  const contextDescription = businessContextSummary.length > 0
    ? `商户业务摘要：${businessContextSummary}。请仅基于商品资料提供中性说明。`
    : "请仅基于商品资料提供中性说明。";

  const requestSlots = orderSlots(new Set<ServiceSlot>([
    "service_need",
    "service_region",
    "appointment_confirmation",
    "service_address",
    ...serviceFields
  ]));
  const priceSlots = orderSlots(new Set<ServiceSlot>(
    ["service_need", ...serviceFields.filter((slot) => PRICE_SLOTS.has(slot))]
  ));

  const flows = [
    createSimpleFlow("service_inquiry", ["service_need", "service_region"], categories, contextDescription),
    createRequestFlow(requestSlots, categories, contextDescription),
    createSimpleFlow("service_price_inquiry", priceSlots, categories, contextDescription)
  ];

  for (const flow of flows) flowDefinitionSchema.parse(flow);

  return {
    flows,
    source: { businessContextSummary, categories, serviceFields },
    warnings
  };
}

function createSimpleFlow(
  name: "service_inquiry" | "service_price_inquiry",
  slots: ServiceSlot[],
  categories: string[],
  contextDescription: string
): FlowDefinition {
  const safeSlots = slots.filter((slot) => !SENSITIVE_SLOTS.has(slot));
  const states: Record<string, FlowStateDefinition> = {};

  safeSlots.forEach((slot, index) => {
    states[`ask_${slot}`] = {
      slot,
      prompt: SLOT_PROMPTS[slot],
      next: index === safeSlots.length - 1 ? "search_service" : `ask_${safeSlots[index + 1]}`,
      terminal: false
    };
  });
  states.search_service = searchState(safeSlots, categories, "answer");
  states.answer = {
    prompt: `${contextDescription} 已根据商品资料查询本次${flowLabel(name)}信息；具体服务范围、价格和安排仍需确认。`,
    terminal: true
  };

  return {
    name,
    intent: name,
    initial_state: `ask_${safeSlots[0] ?? "service_need"}`,
    states
  };
}

function createRequestFlow(slots: ServiceSlot[], categories: string[], contextDescription: string): FlowDefinition {
  const dynamicSlots = slots.filter((slot) => ![
    "service_need",
    "service_region",
    "appointment_confirmation",
    "service_address"
  ].includes(slot));
  const firstDynamicState = dynamicSlots[0] === undefined ? "answer" : `ask_${dynamicSlots[0]}`;
  const states: Record<string, FlowStateDefinition> = {
    ask_service_need: slotState("service_need", "ask_service_region"),
    ask_service_region: slotState("service_region", "search_service"),
    search_service: searchState(["service_need", "service_region"], categories, "ask_appointment_confirmation"),
    ask_appointment_confirmation: {
      slot: "appointment_confirmation",
      prompt: SLOT_PROMPTS.appointment_confirmation,
      transitions: { true: "ask_service_address", false: "declined" },
      terminal: false
    },
    ask_service_address: slotState("service_address", firstDynamicState),
    declined: {
      prompt: `${contextDescription} 已停止预约登记，未收集详细地址或联系方式。`,
      terminal: true
    },
    answer: {
      prompt: `${contextDescription} 已记录本次预约所需信息；具体服务范围、价格和安排仍需确认。`,
      terminal: true
    }
  };

  dynamicSlots.forEach((slot, index) => {
    const nextSlot = dynamicSlots[index + 1];
    states[`ask_${slot}`] = slotState(slot, nextSlot === undefined ? "answer" : `ask_${nextSlot}`);
  });

  return { name: "service_request", intent: "service_request", initial_state: "ask_service_need", states };
}

function slotState(slot: ServiceSlot, next: string): FlowStateDefinition {
  return { slot, prompt: SLOT_PROMPTS[slot], next, terminal: false };
}

function searchState(slots: ServiceSlot[], categories: string[], next: string): FlowStateDefinition {
  return {
    tool: { name: "searchProducts", input: buildSearchInput(slots, categories) },
    next,
    terminal: false
  };
}

function buildSearchQuery(slots: ServiceSlot[], categories: string[]): string {
  const slotParts = slots.filter((slot) => slot !== "service_region").map((slot) => `$slots.${slot}`);
  return [...categories.filter((category) => category.length > 0), ...slotParts].join(" ").trim();
}

function buildSearchInput(slots: ServiceSlot[], categories: string[]): Record<string, unknown> {
  const input: Record<string, unknown> = {
    query: buildSearchQuery(slots, categories)
  };
  if (categories.length === 1) input.category = categories[0];
  return input;
}

function collectServiceFields(products: RecommendedServiceProduct[], warnings: string[]): ServiceSlot[] {
  const slots = new Set<ServiceSlot>();
  const unknownFields = new Set<string>();

  for (const product of products) {
    if (!Array.isArray(product.serviceFields)) {
      if (product.serviceFields !== undefined) warnings.push(`分类“${product.category}”的 serviceFields 不是 string[]，已忽略。`);
      continue;
    }

    for (const value of product.serviceFields) {
      if (typeof value !== "string" || value.trim().length === 0) {
        warnings.push(`分类“${product.category}”包含非字符串或空 serviceField，已忽略。`);
        continue;
      }
      const normalized = value.trim().toLowerCase();
      const slot = FIELD_ALIASES[normalized];
      if (slot === undefined) unknownFields.add(value.trim());
      else slots.add(slot);
    }
  }

  for (const field of unknownFields) warnings.push(`未知 serviceField“${field}”，已忽略。`);
  return orderSlots(slots);
}

function summarizeBusinessContext(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, BUSINESS_CONTEXT_LIMIT);
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter((value) => value.length > 0))].sort((a, b) =>
    a.localeCompare(b, "zh-CN")
  );
}

function orderSlots(slots: Set<ServiceSlot>): ServiceSlot[] {
  return SLOT_ORDER.filter((slot) => slots.has(slot));
}

function flowLabel(name: string): string {
  return name === "service_price_inquiry" ? "询价" : "咨询";
}
