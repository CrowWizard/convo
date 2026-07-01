export type ProductFactSource = "structured" | "dom" | "derived" | "manual";
export type ProductFactConfidence = "high" | "medium" | "low";
export type ProductFactStatus = "approved" | "needs_review" | "rejected";

export type ProductFactInput = {
  key: string;
  value: string;
  source?: ProductFactSource | undefined;
  confidence?: ProductFactConfidence | undefined;
  answerable?: boolean | undefined;
  status?: ProductFactStatus | undefined;
  reason?: string | undefined;
  originalValue?: string | undefined;
  updatedAt?: string | undefined;
  updatedBy?: string | undefined;
};

export type ProductFact = Required<Pick<ProductFactInput, "key" | "value" | "source" | "confidence">> & {
  answerable: boolean;
  status: ProductFactStatus;
  reason?: string | undefined;
  originalValue?: string | undefined;
  updatedAt?: string | undefined;
  updatedBy?: string | undefined;
};

const HIGH_RISK_KEYS = new Set([
  "配料表",
  "食品添加剂",
  "生产日期",
  "过敏原",
  "执行标准",
  "许可证编号",
  "保质期",
  "认证",
  "适用人群"
]);

const LOW_RISK_KEYS = new Set([
  "商品标题",
  "店铺名",
  "已售",
  "销量",
  "运费",
  "发货地",
  "发货时效",
  "发货",
  "品牌",
  "产地",
  "净含量",
  "包装规格",
  "包装方式",
  "型号",
  "规格",
  "颜色分类",
  "套餐类型"
]);

const UNCERTAIN_VALUE_PATTERN = /详见包装|见包装|以包装为准|咨询客服|以实物为准|随机|约|可能|预计/;
const RISK_CONTEXT_PATTERN = /配料|食品添加剂|生产日期|保质期|认证|适用人群|过敏原|执行标准|许可证/;
const NOISE_VALUE_PATTERN = /^(参数信息|图文详情|用户评价|商品详情|展开全部|查看全部|请选择)$/;

export function sanitizeProductFacts(inputs: ProductFactInput[]): ProductFact[] {
  const seen = new Set<string>();
  const result: ProductFact[] = [];

  for (const input of inputs) {
    const key = compactText(input.key).slice(0, 48);
    const value = compactText(input.value).slice(0, 500);
    if (key.length === 0 || value.length === 0) continue;

    const dedupeKey = `${key}:${value}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    result.push(classifyFact({
      ...input,
      key,
      value,
      source: input.source ?? "dom",
      confidence: input.confidence ?? "medium"
    }));
  }

  return result;
}

export function answerableFacts(facts: ProductFact[]): ProductFact[] {
  return facts.filter((fact) => fact.answerable && fact.status === "approved");
}

function classifyFact(input: ProductFactInput & Required<Pick<ProductFactInput, "source" | "confidence">>): ProductFact {
  const key = input.key;
  const value = input.value;
  const existingManualDecision = input.source === "manual" && input.status !== undefined;

  if (isNoise(value)) {
    return baseFact(input, false, "rejected", "字段值为空泛或疑似页面噪声");
  }

  if (UNCERTAIN_VALUE_PATTERN.test(value) && RISK_CONTEXT_PATTERN.test(`${key} ${value}`)) {
    return baseFact(input, false, "needs_review", "字段含不确定表述，不能直接回复客户");
  }

  if (existingManualDecision) {
    return {
      key,
      value,
      source: input.source,
      confidence: input.confidence,
      answerable: input.answerable === true && input.status === "approved",
      status: input.status ?? "needs_review",
      reason: input.reason,
      originalValue: input.originalValue,
      updatedAt: input.updatedAt,
      updatedBy: input.updatedBy
    };
  }

  if (isHighRiskKey(key)) {
    return baseFact(input, false, "needs_review", "食品、认证或安全相关字段需要商户确认");
  }

  if (input.answerable === false || input.status === "rejected") {
    return baseFact(input, false, input.status ?? "rejected", input.reason ?? "导入来源标记为不可回复");
  }

  if (LOW_RISK_KEYS.has(key)) {
    return baseFact(input, true, "approved", input.reason);
  }

  return baseFact(input, false, "needs_review", input.reason ?? "未命中低风险字段规则，需人工确认");
}

function baseFact(
  input: ProductFactInput & Required<Pick<ProductFactInput, "source" | "confidence">>,
  answerable: boolean,
  status: ProductFactStatus,
  reason?: string
): ProductFact {
  return {
    key: input.key,
    value: input.value,
    source: input.source,
    confidence: input.confidence,
    answerable,
    status,
    reason,
    originalValue: input.originalValue,
    updatedAt: input.updatedAt,
    updatedBy: input.updatedBy
  };
}

function isHighRiskKey(key: string): boolean {
  return HIGH_RISK_KEYS.has(key) || [...HIGH_RISK_KEYS].some((riskKey) => key.includes(riskKey));
}

function isNoise(value: string): boolean {
  return value.length < 2 || NOISE_VALUE_PATTERN.test(value);
}

function compactText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
