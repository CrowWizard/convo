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

  it("支持 color 和 size 属性定位", () => {
    const runtime = context("红色大号的那款");
    new ReferenceRegistrar().registerProducts(runtime, {
      results: [
        { id: "red-large", name: "红色大号杯", referenceAttributes: { color: "红色", size: "大号" } },
        { id: "blue-large", name: "蓝色大号杯", referenceAttributes: { color: "蓝色", size: "大号" } }
      ]
    }, "searchProducts", true);

    expect(new ReferenceResolver().resolve(runtime)).toMatchObject({ status: "resolved", entity: { stableKey: "red-large" } });
  });

  it("does not treat an attribute name without a value as a product reference", () => {
    const runtime = context("颜色");
    expect(new ReferenceResolver().resolve(runtime)).toMatchObject({ status: "unresolved" });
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

describe("ReferenceRegistrar boundaries", () => {
  it("only creates a batch from products present in the final reply order", () => {
    const runtime = context("展示");
    const registrar = new ReferenceRegistrar();
    registrar.registerProducts(runtime, productResult(), "searchProducts", "目前展示：\n1. 木制杯\n2. 金属杯");

    const batch = runtime.session.referenceState.presentationBatches.at(-1);
    expect(batch?.entityIds.map((id) => runtime.session.referenceState.entities.find((entity) => entity.id === id)?.stableKey))
      .toEqual(["product-b", "product-a"]);
  });

  it("does not create a batch when the final reply presents no product", () => {
    const runtime = context("展示");
    new ReferenceRegistrar().registerProducts(
      runtime,
      productResult(),
      "searchProducts",
      "这个操作暂时无法处理，我先记录下来。"
    );

    expect(runtime.session.referenceState.presentationBatches).toHaveLength(0);
  });

  it("moves reused entities to the recent end before capacity eviction", () => {
    const runtime = context("展示");
    const registrar = new ReferenceRegistrar();
    const first = registrar.registerProducts(runtime, { results: [{ id: "old", name: "旧商品" }] }, "searchProducts", false)[0];
    expect(first).toBeDefined();

    for (let index = 0; index < 49; index += 1) {
      registrar.registerProducts(runtime, { results: [{ id: `product-${index}`, name: `商品${index}` }] }, "searchProducts", false);
    }
    registrar.registerProducts(runtime, { results: [{ id: "old", name: "旧商品" }] }, "searchProducts", false);
    registrar.registerProducts(runtime, { results: [{ id: "newest", name: "最新商品" }] }, "searchProducts", false);

    expect(runtime.session.referenceState.entities.some((entity) => entity.stableKey === "old")).toBe(true);
    expect(runtime.session.referenceState.entities).toHaveLength(50);
  });
});
