import { describe, expect, it } from "vitest";
import { ReferenceRegistrar } from "../src/reference/reference-registrar.js";
import { ReferenceResolver } from "../src/reference/reference-resolver.js";
import { createRuntimeContext, createSessionState } from "../src/runtime/runtime-context.js";
import { message } from "./helpers.js";

function context(text: string) {
  const incoming = message(text);
  return createRuntimeContext(incoming, createSessionState(incoming), {
    id: incoming.userId,
    tenantId: incoming.tenantId,
    profile: {}
  });
}

function productResult() {
  return {
    results: [
      { id: "product-a", name: "金属杯", referenceAttributes: { material: "金属" } },
      { id: "product-b", name: "木制杯", referenceAttributes: { material: "木制" } }
    ]
  };
}

describe("ReferenceResolver", () => {
  it("按真实展示批次解析序号", () => {
    const runtime = context("第二个多少钱");
    new ReferenceRegistrar().registerProducts(runtime, productResult(), "listActiveProducts", true);

    expect(new ReferenceResolver().resolve(runtime)).toMatchObject({
      status: "resolved",
      slotName: "product_id",
      entity: { stableKey: "product-b" }
    });
  });

  it("越界序号进入澄清", () => {
    const runtime = context("第三款是什么材质");
    new ReferenceRegistrar().registerProducts(runtime, productResult(), "listActiveProducts", true);

    expect(new ReferenceResolver().resolve(runtime)).toMatchObject({ status: "ambiguous", reason: "no_matching_product" });
  });

  it("按商品属性在最近展示批次唯一筛选", () => {
    const runtime = context("木制的那款");
    new ReferenceRegistrar().registerProducts(runtime, productResult(), "listActiveProducts", true);

    expect(new ReferenceResolver().resolve(runtime)).toMatchObject({
      status: "resolved",
      entity: { stableKey: "product-b" }
    });
  });

  it("使用商品详情查询建立的焦点解析这款", () => {
    const runtime = context("这款有库存吗");
    new ReferenceRegistrar().focusProductDetail(runtime, {
      found: true,
      product: { id: "product-a", name: "金属杯", referenceAttributes: { material: "金属" } }
    }, "getProductById");

    expect(new ReferenceResolver().resolve(runtime)).toMatchObject({
      status: "resolved",
      entity: { stableKey: "product-a" }
    });
  });

  it("多个通用对象的相对引用进入澄清", () => {
    const runtime = context("刚才的那个");
    runtime.session.slots.service_need = "安装服务";
    runtime.session.slots.expected_visit_time = "明天下午";
    new ReferenceRegistrar().registerSlots(runtime);

    expect(new ReferenceResolver().resolve(runtime)).toMatchObject({ status: "ambiguous" });
  });
});
