import { describe, expect, it } from "vitest";
import { flowDefinitionSchema } from "../src/flow/flow-types.js";
import { createRecommendedServiceFlows } from "../src/flow/recommended-service-flow-factory.js";

describe("createRecommendedServiceFlows", () => {
  it("按病虫防治字段生成预约流程并保持地址顺序", () => {
    const result = createRecommendedServiceFlows({
      businessContext: "主营病虫防治\n不承诺固定价格。",
      products: [{
        category: "病虫防治",
        serviceFields: ["服务地址", "场所类型", "服务区域", "面积", "联系方式"]
      }]
    });
    const request = getFlow(result, "service_request");
    const stateNames = Object.keys(request.states);

    expect(result.flows.every((flow) => flowDefinitionSchema.safeParse(flow).success)).toBe(true);
    expect(request.states.ask_service_region?.next).toBe("search_service");
    expect(request.states.search_service?.next).toBe("ask_appointment_confirmation");
    expect(request.states.ask_appointment_confirmation?.transitions).toEqual({
      true: "ask_service_address",
      false: "declined"
    });
    expect(stateNames.indexOf("ask_service_region")).toBeLessThan(stateNames.indexOf("ask_service_address"));
    expect(request.states.search_service?.tool?.input).toEqual(expect.objectContaining({
      category: "病虫防治",
      query: "病虫防治 $slots.service_need"
    }));
    expect(request.states.answer?.prompt).toContain("主营病虫防治 不承诺固定价格");
  });

  it("地址字段会自动补充区域并保持区域在地址前", () => {
    const result = createRecommendedServiceFlows({
      businessContext: "提供上门维修。",
      products: [{ category: "家电维修", serviceFields: ["详细地址"] }]
    });
    const slots = flowSlots(getFlow(result, "service_request"));

    expect(slots).toEqual([
      "service_need",
      "service_region",
      "appointment_confirmation",
      "service_address"
    ]);
  });

  it("按家电维修字段确定性生成且未知字段产生 warning", () => {
    const input = {
      businessContext: "提供家电故障检测与维修咨询。",
      products: [{ category: "家电维修", serviceFields: ["问题描述", "预约时间", "联系电话", "机器序列号", 42] }]
    };
    const first = createRecommendedServiceFlows(input);
    const second = createRecommendedServiceFlows(input);
    const request = getFlow(first, "service_request");

    expect(first).toEqual(second);
    expect(request.states.ask_expected_visit_time?.slot).toBe("expected_visit_time");
    expect(request.states.ask_contact_info?.slot).toBe("contact_info");
    expect(first.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining("机器序列号"),
      expect.stringContaining("非字符串")
    ]));
  });

  it("多分类不传 category 并把分类文本纳入 query", () => {
    const result = createRecommendedServiceFlows({
      businessContext: "综合上门服务。",
      products: [
        { category: "家电维修", serviceFields: [] },
        { category: "病虫防治", serviceFields: [] }
      ]
    });

    for (const flow of result.flows) {
      const input = flow.states.search_service?.tool?.input ?? {};
      expect(input).not.toHaveProperty("category");
      expect(input.query).toContain("家电维修");
      expect(input.query).toContain("病虫防治");
    }
  });

  it("仅预约流程收集地址和联系方式，询价不越过隐私边界", () => {
    const result = createRecommendedServiceFlows({
      businessContext: "上门维修。",
      products: [{ category: "维修", serviceFields: ["详细地址", "联系电话", "所在地区"] }]
    });

    expect(flowSlots(getFlow(result, "service_request"))).toEqual(expect.arrayContaining(["service_address", "contact_info"]));
    expect(flowSlots(getFlow(result, "service_inquiry"))).not.toEqual(expect.arrayContaining(["service_address", "contact_info"]));
    expect(flowSlots(getFlow(result, "service_price_inquiry"))).not.toEqual(expect.arrayContaining(["service_address", "contact_info"]));
  });

  it("空数据生成三个最小合法流程并清理 businessContext 控制字符和长度", () => {
    const result = createRecommendedServiceFlows({ businessContext: `\u0000${"业务".repeat(200)}`, products: [] });

    expect(result.flows.map((flow) => flow.name)).toEqual([
      "service_inquiry",
      "service_request",
      "service_price_inquiry"
    ]);
    expect(result.source.categories).toEqual([]);
    expect(result.source.serviceFields).toEqual([]);
    expect(result.source.businessContextSummary.length).toBeLessThanOrEqual(160);
    expect(result.source.businessContextSummary).not.toMatch(/[\u0000-\u001f]/);
  });
});

function getFlow(result: ReturnType<typeof createRecommendedServiceFlows>, name: string) {
  const flow = result.flows.find((candidate) => candidate.name === name);
  if (flow === undefined) throw new Error(`缺少 Flow：${name}`);
  return flow;
}

function flowSlots(flow: ReturnType<typeof getFlow>): string[] {
  return Object.values(flow.states).flatMap((state) => state.slot === undefined ? [] : [state.slot]);
}
