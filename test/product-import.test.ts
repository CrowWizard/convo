import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { registerProductAdminRoutes } from "../src/admin/http/product-admin-routes.js";
import type { AppDatabase } from "../src/db/drizzle.js";
import { sourceAttributePatch } from "../src/products/import/diff-apply.js";
import {
  buildTaobaoProductFromSnapshot,
  extractTaobaoItemId,
  isTaobaoItemUrl,
  normalizeTaobaoUrl
} from "../src/products/import/taobao-adapter.js";

describe("Product import taobao helpers", () => {
  it("should normalize taobao item url", () => {
    const url = normalizeTaobaoUrl("https://item.taobao.com/item.htm?id=123456&spm=a21");

    expect(url).toBe("https://item.taobao.com/item.htm?id=123456");
    expect(extractTaobaoItemId(url ?? "")).toBe("123456");
    expect(isTaobaoItemUrl(url ?? "")).toBe(true);
  });

  it("should build product from taobao detail snapshot", () => {
    const result = buildTaobaoProductFromSnapshot({
      url: "https://item.taobao.com/item.htm?id=976959689814",
      siteType: "taobao",
      itemId: "976959689814",
      title: "HiMeter USB 电压电流表 - 淘宝网",
      subtitle: "USB 测试仪现货发售",
      metaDescription: "知芯电子 HiMeter USB 电压电流表，适合客服检索。",
      priceText: "价格 ￥168.00",
      stockText: "库存 12 件",
      skuOptions: ["颜色分类：标准版", "套餐类型：官方标配"],
      skuDimensions: [],
      skuDetails: [],
      facts: [],
      rawStructuredHints: {},
      detailAttributes: { 型号: "HiMeter", 品牌: "GoodChip" },
      mainImages: ["https://img.alicdn.com/main.jpg"],
      descImages: ["https://img.alicdn.com/detail.jpg"],
      images: ["https://img.alicdn.com/item.jpg"],
      visibleText: "HiMeter USB 电压电流表\n价格 ￥168.00\n库存 12 件"
    }, "976959689814", "job-1", "tenant-1");

    expect(result.confidence).toBe("medium");
    expect(result.product).toMatchObject({
      id: "taobao-976959689814",
      name: "HiMeter USB 电压电流表",
      spec: "HiMeter",
      price: "￥168.00",
      stock: "库存 12 件"
    });
    expect(result.product.description).toContain("USB 测试仪现货发售");
    expect(result.product.description).toContain("品牌: GoodChip");
    expect(result.product.attributes).toMatchObject({
      sourcePlatform: "taobao",
      itemId: "976959689814",
      siteType: "taobao",
      images: [
        "https://img.alicdn.com/main.jpg",
        "https://img.alicdn.com/detail.jpg",
        "https://img.alicdn.com/item.jpg"
      ],
      mainImages: ["https://img.alicdn.com/main.jpg"],
      descImages: ["https://img.alicdn.com/detail.jpg"],
      rawPriceText: "价格 ￥168.00",
      extractionConfidence: "medium"
    });
    expect(result.product.attributes.facts).toContainEqual(expect.objectContaining({
      key: "品牌",
      value: "GoodChip",
      answerable: true,
      status: "approved"
    }));
  });

  it("should keep risky food fields out of answerable facts", () => {
    const result = buildTaobaoProductFromSnapshot({
      url: "https://detail.tmall.com/item.htm?id=1016617864188",
      siteType: "tmall",
      itemId: "1016617864188",
      title: "乳玉皇妃 奶制品",
      subtitle: "",
      metaDescription: "",
      priceText: "￥39.90",
      stockText: "库存 200 件",
      skuOptions: [],
      skuDimensions: [],
      skuDetails: [],
      facts: [],
      rawStructuredHints: {},
      detailAttributes: { 品牌: "乳玉皇妃", 配料表: "详见包装说明", 食品添加剂: "详见包装说明" },
      mainImages: ["https://img.alicdn.com/main.jpg"],
      descImages: [],
      images: [],
      visibleText: "配料表：详见包装说明"
    }, "1016617864188", "job-1", "tenant-1");

    expect(result.product.attributes.facts).toContainEqual(expect.objectContaining({
      key: "品牌",
      value: "乳玉皇妃",
      answerable: true,
      status: "approved"
    }));
    expect(result.product.attributes.facts).toContainEqual(expect.objectContaining({
      key: "配料表",
      value: "详见包装说明",
      answerable: false,
      status: "needs_review"
    }));
  });

  it("should aggregate price and stock from sku details", () => {
    const result = buildTaobaoProductFromSnapshot({
      url: "https://item.taobao.com/item.htm?id=976959689814",
      siteType: "taobao",
      itemId: "976959689814",
      title: "HiMeter USB 电压电流表",
      subtitle: "",
      metaDescription: "",
      priceText: "",
      stockText: "",
      skuOptions: [],
      skuDimensions: [{
        pid: "1627207",
        name: "颜色分类",
        values: [
          { vid: "1", name: "PM101" },
          { vid: "2", name: "PM101S" }
        ]
      }],
      skuDetails: [
        {
          skuId: "sku-1",
          propPath: "1627207:1",
          options: [{ pid: "1627207", name: "颜色分类", vid: "1", value: "PM101" }],
          price: "￥15",
          promotionPrice: "￥12",
          quantity: 0,
          quantityText: "无货",
          available: false
        },
        {
          skuId: "sku-2",
          propPath: "1627207:2",
          options: [{ pid: "1627207", name: "颜色分类", vid: "2", value: "PM101S" }],
          price: "￥79",
          promotionPrice: "￥69",
          quantity: 2,
          quantityText: "即将售罄",
          available: true
        }
      ],
      facts: [],
      rawStructuredHints: {},
      detailAttributes: {},
      mainImages: ["https://img.alicdn.com/main.jpg"],
      descImages: [],
      images: [],
      visibleText: ""
    }, "976959689814", "job-1", "tenant-1");

    expect(result.product.price).toBe("￥12-69");
    expect(result.product.stock).toBe("1 款有货，1 款无货");
    expect(result.product.attributes.skuDetails).toContainEqual(expect.objectContaining({
      skuId: "sku-1",
      quantity: 0,
      available: false
    }));
  });

  it("should mark incomplete taobao snapshot as low confidence", () => {
    const result = buildTaobaoProductFromSnapshot({
      url: "https://item.taobao.com/item.htm?id=123456",
      siteType: "taobao",
      itemId: "123456",
      title: "登录",
      subtitle: "",
      metaDescription: "",
      priceText: "",
      stockText: "",
      skuOptions: [],
      skuDimensions: [],
      skuDetails: [],
      facts: [],
      rawStructuredHints: {},
      detailAttributes: {},
      mainImages: [],
      descImages: [],
      images: [],
      visibleText: "请登录后查看商品，安全验证"
    }, "123456", "job-1", "tenant-1");

    expect(result.confidence).toBe("low");
    expect(result.product.name).toBe("淘宝商品 123456");
    expect(result.product.price).toBe("待商家确认");
    expect(result.product.stock).toBe("待商家确认");
    expect(result.warnings).toContain("页面可能触发登录、验证码或风控提示");
    expect(result.warnings).toContain("详情页未抽取到商品标题");
  });
});

describe("Product import locked attribute merge", () => {
  it("only merges source metadata and preserves nested manual fields", () => {
    const patch = sourceAttributePatch({
      source: { platform: "taobao", url: "https://item.taobao.com/item.htm?id=1", manualLabel: "incoming" },
      diagnostics: { warnings: ["new"] },
      snapshotId: "snapshot-1",
      schemaVersion: "ecom-product-snapshot/v1",
      capturedAt: "2026-07-11T12:00:00.000Z",
      sourceJobId: "job-2",
      pricing: { current: 1 },
      seller: { name: "incoming seller" },
      businessField: "incoming"
    }, {
      source: { manualLabel: "kept", channel: "admin" },
      diagnostics: { reviewedBy: "account-1" },
      pricing: { current: 999 },
      businessField: "manual"
    });

    expect(patch).toEqual({
      source: {
        manualLabel: "kept",
        channel: "admin",
        platform: "taobao",
        url: "https://item.taobao.com/item.htm?id=1"
      },
      diagnostics: { reviewedBy: "account-1", warnings: ["new"] },
      snapshotId: "snapshot-1",
      schemaVersion: "ecom-product-snapshot/v1",
      capturedAt: "2026-07-11T12:00:00.000Z",
      sourceJobId: "job-2"
    });
    expect(patch).not.toHaveProperty("pricing");
    expect(patch).not.toHaveProperty("seller");
    expect(patch).not.toHaveProperty("businessField");
  });
});

describe("Product Admin API auth boundary", () => {
  it("should reject unauthenticated product import capabilities lookup", async () => {
    const app = Fastify({ logger: false });
    await registerProductAdminRoutes(app, { db: {} as AppDatabase });
    await app.ready();

    const response = await app.inject({ method: "GET", url: "/api/admin/product-import/capabilities" });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: "unauthorized" });
    await app.close();
  });
});
