import { describe, expect, it } from "vitest";
import { adaptProductSnapshot } from "../src/products/import/snapshot-adapter.js";
import {
  PRODUCT_SNAPSHOT_PLATFORMS,
  PRODUCT_SNAPSHOT_SCHEMA_VERSION,
  productSnapshotSchema,
  type ProductSnapshot
} from "../src/products/import/product-snapshot.js";

function buildSnapshot(platform: ProductSnapshot["source"]["platform"] = "taobao"): ProductSnapshot {
  return {
    schemaVersion: PRODUCT_SNAPSHOT_SCHEMA_VERSION,
    snapshotId: "d9428888-122b-4b5f-b7e8-5f8a9d81ad22",
    source: {
      platform,
      url: `https://example.com/items/sku-1`,
      itemId: "sku-1"
    },
    capturedAt: "2026-07-11T12:00:00.000Z",
    title: "测试商品",
    category: "electronics",
    pricing: { current: 19.9, original: 29.9, currency: "CNY" },
    media: { images: ["https://example.com/image.jpg"], videos: [] },
    attributes: { brand: "GoodChip" },
    variants: [
      { id: "v1", title: "黑色", stock: 3, available: true, attributes: { color: "black" } },
      { id: "v2", title: "白色", stock: 2, available: true, attributes: { color: "white" } }
    ],
    seller: { id: "seller-1", name: "测试店铺" },
    description: { text: "商品描述" },
    evidence: [{ field: "title", source: "dom", confidence: "high" }],
    diagnostics: { collectorVersion: "1.0.0", warnings: [], errors: [], details: {} }
  };
}

describe("ProductSnapshot v1", () => {
  it.each(PRODUCT_SNAPSHOT_PLATFORMS)("accepts %s platform snapshot", (platform) => {
    expect(productSnapshotSchema.safeParse(buildSnapshot(platform)).success).toBe(true);
  });

  it("rejects unsupported platform, invalid UUID, URL and ISO timestamp", () => {
    const snapshot = buildSnapshot() as Record<string, unknown>;
    snapshot.snapshotId = "not-a-uuid";
    snapshot.capturedAt = "2026-07-11";
    snapshot.source = { platform: "jd", url: "not-a-url", itemId: "" };

    const result = productSnapshotSchema.safeParse(snapshot);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path.join("."))).toEqual(expect.arrayContaining([
        "snapshotId",
        "capturedAt",
        "source.platform",
        "source.url",
        "source.itemId"
      ]));
    }
  });

  it("rejects oversized arrays and objects", () => {
    const snapshot = buildSnapshot() as ProductSnapshot;
    snapshot.media.images = Array.from({ length: 101 }, (_, index) => `https://example.com/${index}.jpg`);
    snapshot.attributes = Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`key${index}`, index]));

    expect(productSnapshotSchema.safeParse(snapshot).success).toBe(false);
  });

  it.each([
    { value: "x".repeat(10_001), label: "string" },
    { value: Array.from({ length: 501 }, () => 1), label: "array" },
    { value: Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`key${index}`, index])), label: "object" },
    { value: { a: { b: { c: { d: { e: { f: { g: true } } } } } } }, label: "depth" }
  ])("rejects bounded unknown nested $label values", ({ value }) => {
    const snapshot = buildSnapshot();
    snapshot.attributes = { nested: value };

    expect(productSnapshotSchema.safeParse(snapshot).success).toBe(false);
  });
});

describe("Snapshot adapter", () => {
  it("maps a valid snapshot and validates ProductInput", () => {
    const result = adaptProductSnapshot(buildSnapshot("1688"), "tenant-1", "job-1");

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.product).toMatchObject({
      id: "sku-1",
      category: "electronics",
      name: "测试商品",
      spec: "黑色、白色",
      description: "商品描述",
      price: "CNY 19.9",
      stock: "5",
      status: "active",
      sortOrder: 0
    });
    expect(result.product.attributes).toMatchObject({
      sourcePlatform: "1688",
      sourceUrl: "https://example.com/items/sku-1",
      itemId: "sku-1",
      sourceJobId: "job-1",
      tenantId: "tenant-1"
    });
    expect(result.confidence).toBe("high");
  });

  it("uses stable defaults and warnings for optional missing fields", () => {
    const snapshot = buildSnapshot();
    delete snapshot.category;
    snapshot.pricing = {};
    snapshot.media = { images: [], videos: [] };
    snapshot.variants = [];
    snapshot.description = { text: "", html: "<p>安全描述</p><script>alert(1)</script>" };

    const result = adaptProductSnapshot(snapshot, "tenant-1", "job-1");

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.product).toMatchObject({
      category: "other_products",
      spec: "默认规格",
      description: "安全描述",
      price: "",
      stock: ""
    });
    expect(result.warnings).toEqual(expect.arrayContaining([
      "快照未提供当前价格",
      "快照未提供可汇总库存",
      "快照未提供商品图片",
      "快照未提供商品规格，已使用默认规格"
    ]));
    expect(result.confidence).toBe("low");
  });

  it("returns diagnostics when runtime input no longer satisfies snapshot schema", () => {
    const snapshot = buildSnapshot();
    snapshot.title = "";

    const result = adaptProductSnapshot(snapshot, "tenant-1", "job-1");

    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: "snapshot_schema_invalid",
      field: "title"
    }));
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: "snapshot_collector_diagnostics",
      field: "diagnostics"
    }));
  });
});
