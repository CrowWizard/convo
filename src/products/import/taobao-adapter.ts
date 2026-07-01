import { access } from "node:fs/promises";
import { chromium, type Page } from "patchright";
import { z } from "zod";
import { answerableFacts, sanitizeProductFacts, type ProductFactInput } from "./product-fact-sanitizer.js";
import { productInputSchema, type ProductInput } from "./product-input.js";
import {
  ProductImportControlledError,
  type ProductImportContext,
  type ProductImportConfidence,
  type ProductImportDiscoveryResult,
  type ProductImportPreviewItemInput,
  type ProductImportSourceInput,
  type ProductImportValidationResult,
  type ProductSourceAdapter
} from "./product-source-adapter.js";

const taobaoConfigSchema = z.object({
  shopUrl: z.string().url(),
  categoryUrls: z.array(z.string().url()).default([]),
  itemUrls: z.array(z.string().url()).default([]),
  maxItems: z.number().int().positive().max(500).default(80),
  useCleaner: z.boolean().default(true)
}).strict();

type TaobaoConfig = z.infer<typeof taobaoConfigSchema>;

const DEFAULT_SCRAPE_TIMEOUT_MS = 30_000;
const MAX_SNAPSHOT_TEXT_LENGTH = 4_000;

const sellerSnapshotSchema = z.object({
  sellerId: z.string().optional(),
  shopId: z.string().optional(),
  shopName: z.string().optional(),
  sellerNick: z.string().optional(),
  sellerType: z.string().optional()
}).strict();

const skuDimensionSnapshotSchema = z.object({
  pid: z.string(),
  name: z.string(),
  values: z.array(z.object({
    vid: z.string(),
    name: z.string(),
    image: z.string().optional(),
    selected: z.boolean().optional(),
    empty: z.boolean().optional()
  }).strict())
}).strict();

const skuDetailSnapshotSchema = z.object({
  skuId: z.string(),
  propPath: z.string().default(""),
  options: z.array(z.object({
    pid: z.string(),
    name: z.string(),
    vid: z.string(),
    value: z.string()
  }).strict()).default([]),
  price: z.string().optional(),
  priceTitle: z.string().optional(),
  promotionPrice: z.string().optional(),
  promotionPriceTitle: z.string().optional(),
  quantity: z.number().int().optional(),
  quantityText: z.string().optional(),
  available: z.boolean(),
  logisticsTime: z.string().optional()
}).strict();

const factSnapshotSchema = z.object({
  key: z.string(),
  value: z.string(),
  source: z.enum(["structured", "dom", "derived", "manual"]).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  answerable: z.boolean().optional(),
  status: z.enum(["approved", "needs_review", "rejected"]).optional(),
  reason: z.string().optional(),
  originalValue: z.string().optional(),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional()
}).strict();

const mediaSnapshotSchema = z.object({
  mainImages: z.array(z.string().url()).default([]),
  descImages: z.array(z.object({ url: z.string().url(), label: z.string().optional() }).strict()).default([])
}).strict();

const taobaoPageSnapshotSchema = z.object({
  url: z.string().url(),
  siteType: z.string().default(""),
  itemId: z.string().default(""),
  title: z.string().default(""),
  subtitle: z.string().default(""),
  metaDescription: z.string().default(""),
  priceText: z.string().default(""),
  stockText: z.string().default(""),
  skuOptions: z.array(z.string()).default([]),
  seller: sellerSnapshotSchema.optional(),
  media: mediaSnapshotSchema.optional(),
  skuDimensions: z.array(skuDimensionSnapshotSchema).default([]),
  skuDetails: z.array(skuDetailSnapshotSchema).default([]),
  facts: z.array(factSnapshotSchema).default([]),
  rawStructuredHints: z.record(z.unknown()).default({}),
  detailAttributes: z.record(z.string()).default({}),
  mainImages: z.array(z.string().url()).default([]),
  descImages: z.array(z.string().url()).default([]),
  images: z.array(z.string().url()).default([]),
  visibleText: z.string().default("")
}).passthrough();

export type TaobaoPageSnapshot = z.infer<typeof taobaoPageSnapshotSchema>;

export type TaobaoProductBuildResult = {
  product: ProductInput;
  confidence: ProductImportConfidence;
  warnings: string[];
};

const taobaoSnapshotScript = String.raw`(() => {
  const compact = (value) => String(value || "").replace(/\s+/g, " ").trim();
  const bodyText = document.body ? document.body.innerText : "";
  const unique = (values) => Array.from(new Set(values.filter(Boolean)));
  const normalizeImageUrl = (value) => {
    const raw = compact(value).replace(/^\/\//, "https://");
    return /^https?:\/\//.test(raw) ? raw : "";
  };
  const toRecord = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const readIceRes = () => {
    const context = window.__ICE_APP_CONTEXT__;
    return toRecord(toRecord(toRecord(toRecord(context).loaderData).home).data).res || null;
  };
  const textFromPrice = (price) => {
    const record = toRecord(price);
    const text = record.priceText
      || record.price
      || record.value
      || record.text
      || record.priceMoney
      || record.cent
      || record.priceCent
      || record.priceTextList;
    if (typeof record.cent === "number") return "￥" + (record.cent / 100).toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
    if (typeof record.priceCent === "number") return "￥" + (record.priceCent / 100).toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
    return compact(Array.isArray(text) ? text.join("-") : text);
  };
  const numberFromStock = (value) => {
    const text = compact(value);
    const matched = /\d+/.exec(text);
    return matched ? Number(matched[0]) : Number.NaN;
  };
  const readSku = (res) => {
    const skuBase = toRecord(res.skuBase);
    const skuCore = toRecord(res.skuCore);
    const props = Array.isArray(skuBase.props) ? skuBase.props : [];
    const dimensions = props.map((prop) => {
      const values = Array.isArray(prop.values) ? prop.values : [];
      return {
        pid: compact(prop.pid || prop.propId || prop.name),
        name: compact(prop.name || prop.propName || prop.pid),
        values: values.map((value) => ({
          vid: compact(value.vid || value.valueId || value.name),
          name: compact(value.name || value.valueName || value.vid),
          image: normalizeImageUrl(value.image || value.img || value.url),
          selected: value.selected === true,
          empty: value.empty === true || value.disabled === true
        })).filter((value) => value.vid.length > 0 || value.name.length > 0)
      };
    }).filter((prop) => prop.name.length > 0 && prop.values.length > 0);
    const dimensionMap = new Map(dimensions.flatMap((dimension) => dimension.values.map((value) => [
      String(dimension.pid) + ":" + String(value.vid),
      { pid: dimension.pid, name: dimension.name, vid: value.vid, value: value.name }
    ])));
    const sku2info = toRecord(skuCore.sku2info);
    const skus = Array.isArray(skuBase.skus) ? skuBase.skus : [];
    const details = skus.map((sku) => {
      const skuId = compact(sku.skuId || sku.sku_id || sku.id);
      const propPath = compact(sku.propPath || sku.properties || "");
      const info = toRecord(sku2info[skuId]);
      const quantity = Number(info.quantity ?? info.stock ?? info.inventory ?? info.quantityText ?? info.stockText);
      const fallbackQuantity = Number.isFinite(quantity) ? quantity : numberFromStock(info.quantityText || info.stockText || info.title);
      const quantityText = compact(info.quantityText || info.stockText || info.title || info.stockDesc || "");
      const price = textFromPrice(info.price || info.originPrice || info.originalPrice || info.reservePrice || info);
      const promotionPrice = textFromPrice(info.promotionPrice || info.subPrice || info.finalPrice || info.activityPrice);
      return {
        skuId,
        propPath,
        options: propPath.split(";").map((part) => dimensionMap.get(part)).filter(Boolean),
        price,
        priceTitle: compact(toRecord(info.price).title || ""),
        promotionPrice,
        promotionPriceTitle: compact(toRecord(info.promotionPrice).title || ""),
        quantity: Number.isFinite(fallbackQuantity) ? fallbackQuantity : undefined,
        quantityText,
        available: quantityText ? !/无货|缺货|已售罄|暂时售罄|卖光|下架/.test(quantityText) : fallbackQuantity > 0,
        logisticsTime: compact(info.logisticsTime || "")
      };
    }).filter((sku) => sku.skuId.length > 0);
    return { dimensions, details };
  };
  const readMeta = (selector) => compact(document.querySelector(selector)?.getAttribute("content"));
  const res = readIceRes();
  const item = toRecord(toRecord(res).item);
  const sellerRecord = toRecord(toRecord(res).seller);
  const componentsVO = toRecord(toRecord(res).componentsVO);
  const sku = res ? readSku(res) : { dimensions: [], details: [] };
  const title = readMeta('meta[property="og:title"]')
    || readMeta('meta[name="title"]')
    || compact(item.title)
    || compact(document.querySelector("h1")?.textContent)
    || compact(document.title);
  const metaDescription = readMeta('meta[name="description"]') || readMeta('meta[property="og:description"]');
  const elements = Array.from(document.querySelectorAll("body *"));
  const texts = elements
    .map((element) => compact(element.textContent))
    .filter((text) => text.length > 1 && text.length <= 240);
  const firstBy = (patterns) => texts.find((text) => patterns.some((pattern) => pattern.test(text))) || "";
  const priceText = textFromPrice(toRecord(componentsVO.priceVO))
    || firstBy([/[¥￥]\s*\d/, /(?:价格|促销价|券后价|到手价).{0,40}\d/]);
  const stockText = firstBy([/库存.{0,40}/, /(?:现货|有货|缺货|库存紧张)/]);
  const skuOptions = unique([
    ...sku.dimensions.flatMap((dimension) => dimension.values.map((value) => value.name)),
    ...texts.filter((text) => /(?:颜色分类|套餐类型|型号|规格|版本|功率|电压|电流)/.test(text))
  ])
    .slice(0, 20);
  const detailAttributes = {};
  for (const line of bodyText.split(/\n+/).map(compact)) {
    const matched = /^([^：:]{2,24})[：:]\s*(.{1,120})$/.exec(line);
    if (matched && Object.keys(detailAttributes).length < 24) {
      detailAttributes[matched[1].trim()] = matched[2].trim();
    }
  }
  const structuredImages = Array.isArray(item.images) ? item.images.map(normalizeImageUrl) : [];
  const images = unique([...structuredImages, ...Array.from(document.images)
    .map((image) => image.currentSrc || image.src)
    .map((src) => compact(src).replace(/^\/\//, "https://"))
    .filter((src) => /^https?:\/\//.test(src) && /(?:alicdn|taobao|tmall|tbcdn)/.test(src))])
    .slice(0, 24);
  const descImages = unique(Array.from(document.querySelectorAll("#imageTextInfo-container img, #description img, #J_DivItemDesc img"))
    .map((image) => normalizeImageUrl(image.currentSrc || image.src)))
    .slice(0, 40);
  const facts = Object.entries(detailAttributes).map(([key, value]) => ({ key, value: String(value), source: "dom", confidence: "medium" }));
  const delivery = toRecord(componentsVO.deliveryVO);
  for (const [key, value] of [["发货地", delivery.from], ["发货时效", delivery.deliveryTime], ["运费", delivery.postage]]) {
    if (compact(value).length > 0) facts.push({ key, value: compact(value), source: "structured", confidence: "high" });
  }
  return {
    siteType: /(^|\.)tmall\.com$/.test(location.hostname) ? "tmall" : "taobao",
    itemId: compact(item.itemId || new URL(location.href).searchParams.get("id") || ""),
    title,
    metaDescription,
    priceText,
    stockText,
    skuOptions,
    seller: {
      sellerId: compact(sellerRecord.sellerId),
      shopId: compact(sellerRecord.shopId),
      shopName: compact(sellerRecord.shopName),
      sellerNick: compact(sellerRecord.sellerNick || sellerRecord.nick),
      sellerType: compact(sellerRecord.sellerType)
    },
    skuDimensions: sku.dimensions,
    skuDetails: sku.details,
    facts,
    detailAttributes,
    mainImages: structuredImages,
    descImages,
    images,
    media: { mainImages: structuredImages, descImages: descImages.map((url) => ({ url })) },
    rawStructuredHints: { spuId: item.spuId || "", hasIceContext: Boolean(res) },
    visibleText: compact(bodyText).slice(0, ${MAX_SNAPSHOT_TEXT_LENGTH})
  };
})()`;

export class TaobaoProductSourceAdapter implements ProductSourceAdapter {
  public readonly kind = "taobao" as const;

  public isEnabled(): boolean {
    return true;
  }

  public async validateInput(input: ProductImportSourceInput): Promise<ProductImportValidationResult> {
    if (input.kind !== this.kind) {
      return { ok: false, errors: ["来源类型必须是 taobao"] };
    }

    const parsed = taobaoConfigSchema.safeParse({ ...input.config, shopUrl: input.url ?? input.config.shopUrl });
    if (!parsed.success) {
      return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) };
    }

    return {
      ok: true,
      errors: [],
      normalized: {
        kind: this.kind,
        name: input.name.trim(),
        url: parsed.data.shopUrl,
        config: parsed.data
      }
    };
  }

  public async discover(
    input: ProductImportSourceInput,
    context: ProductImportContext
  ): Promise<ProductImportDiscoveryResult> {
    const config = taobaoConfigSchema.parse(input.config);
    await requireProfileDir(context.env.ITEM_SCRAPE_USER_DATA_DIR);

    const urls = new Set<string>();
    for (const url of [config.shopUrl, ...config.categoryUrls, ...config.itemUrls]) {
      const normalized = normalizeTaobaoUrl(url);
      if (normalized !== null && isTaobaoItemUrl(normalized)) urls.add(normalized);
    }

    if (urls.size === 0) {
      throw new ProductImportControlledError(
        "taobao_discovery_not_implemented",
        "当前后端仅支持从单品 URL 生成预览；店铺和分类自动发现需要补充浏览器抓取实现"
      );
    }

    return {
      items: [...urls].slice(0, config.maxItems).map((url) => {
        const itemId = extractTaobaoItemId(url);
        return itemId === null ? { url } : { url, itemId };
      }),
      warnings: []
    };
  }

  public async extract(
    discovered: ProductImportDiscoveryResult,
    context: ProductImportContext
  ): Promise<ProductImportPreviewItemInput[]> {
    const userDataDir = await requireProfileDir(context.env.ITEM_SCRAPE_USER_DATA_DIR);
    const timeout = context.env.ITEM_SCRAPE_TIMEOUT_MS ?? DEFAULT_SCRAPE_TIMEOUT_MS;
    const headless = context.env.ITEM_SCRAPE_HEADLESS ?? true;

    try {
      const browserContext = await chromium.launchPersistentContext(userDataDir, {
        headless,
        locale: "zh-CN",
        viewport: { width: 1365, height: 900 },
        timeout
      });
      try {
        const page = await browserContext.newPage();
        const previewItems: ProductImportPreviewItemInput[] = [];
        for (const [index, item] of discovered.items.entries()) {
          previewItems.push(await extractPreviewItem(
            page,
            item.url,
            item.itemId,
            index,
            context,
            timeout,
            discovered.warnings
          ));
        }
        await page.close().catch(() => undefined);
        return previewItems;
      } finally {
        await browserContext.close().catch(() => undefined);
      }
    } catch (error) {
      const warning = `Patchright 启动失败，已降级为 URL 预览：${errorMessage(error)}`;
      return discovered.items.map((item, index) => {
        const itemId = item.itemId ?? extractTaobaoItemId(item.url) ?? `${index + 1}`;
        const product = buildPlaceholderProduct(item.url, itemId, context.jobId, context.tenantId, [warning]);
        return buildPreviewItem(product, "low", [warning, ...discovered.warnings], item.url);
      });
    }
  }
}

async function extractPreviewItem(
  page: Page,
  url: string,
  discoveredItemId: string | undefined,
  index: number,
  context: ProductImportContext,
  timeout: number,
  discoveredWarnings: string[]
): Promise<ProductImportPreviewItemInput> {
  const itemId = discoveredItemId ?? extractTaobaoItemId(url) ?? `${index + 1}`;

  try {
    const snapshot = await scrapeTaobaoDetailPage(page, url, timeout);
    const built = buildTaobaoProductFromSnapshot(snapshot, itemId, context.jobId, context.tenantId);
    return buildPreviewItem(built.product, built.confidence, [...built.warnings, ...discoveredWarnings], snapshot.url);
  } catch (error) {
    const warning = `详情页抓取失败，已降级为 URL 预览：${errorMessage(error)}`;
    const product = buildPlaceholderProduct(url, itemId, context.jobId, context.tenantId, [warning]);
    return buildPreviewItem(product, "low", [warning, ...discoveredWarnings], url);
  }
}

async function scrapeTaobaoDetailPage(page: Page, url: string, timeout: number): Promise<TaobaoPageSnapshot> {
  page.setDefaultTimeout(timeout);
  page.setDefaultNavigationTimeout(timeout);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout });
  await page.waitForLoadState("networkidle", { timeout: Math.min(timeout, 8_000) }).catch(() => undefined);
  const rawSnapshot = await page.evaluate(taobaoSnapshotScript);
  const rawRecord = toRecord(rawSnapshot);
  return taobaoPageSnapshotSchema.parse({ ...rawRecord, url: page.url() || url });
}

export function buildTaobaoProductFromSnapshot(
  snapshot: TaobaoPageSnapshot,
  itemId: string,
  jobId: string,
  tenantId: string
): TaobaoProductBuildResult {
  const title = normalizeProductTitle(snapshot.title);
  const detailAttributes = normalizeDetailAttributes(snapshot.detailAttributes, snapshot.visibleText);
  const skuOptions = normalizeSkuOptions(snapshot.skuOptions, detailAttributes);
  const images = mergeImages(snapshot);
  const skuDetails = normalizeSkuDetails(snapshot.skuDetails ?? []);
  const price = aggregatePrice(snapshot.priceText, skuDetails);
  const stock = aggregateStock(snapshot.stockText, skuDetails);
  const facts = sanitizeProductFacts(collectFactCandidates(snapshot, detailAttributes, title));
  const safeFacts = answerableFacts(facts);
  const warnings = collectSnapshotWarnings(snapshot, title, price, stock);
  const confidence: ProductImportConfidence = title.length > 0 && (price.length > 0 || images.length > 0)
    ? "medium"
    : "low";
  const description = buildDescription(snapshot, safeFacts);
  const spec = inferSpec(detailAttributes, skuOptions, skuDetails, itemId);

  return {
    product: {
      id: `taobao-${itemId}`,
      category: "other_products",
      name: title.length > 0 ? title : `淘宝商品 ${itemId}`,
      spec,
      description: description.length > 0 ? description : "由淘宝详情页生成的候选商品，请在后台维护页确认。",
      price: price.length > 0 ? price : "待商家确认",
      stock: stock.length > 0 ? stock : "待商家确认",
      status: "active",
      sortOrder: 0,
      attributes: {
        sourcePlatform: "taobao",
        sourceUrl: snapshot.url,
        sourceJobId: jobId,
        itemId,
        spuId: String(snapshot.rawStructuredHints?.spuId ?? "") || undefined,
        siteType: snapshot.siteType,
        seller: snapshot.seller,
        media: buildMedia(snapshot),
        images,
        mainImages: snapshot.mainImages,
        descImages: snapshot.descImages,
        skuDimensions: snapshot.skuDimensions ?? [],
        skuDetails,
        skuOptions,
        facts,
        answerableFacts: safeFacts,
        detailAttributes,
        aliases: buildAliases(title),
        tags: buildTags(title, detailAttributes),
        rawStructuredHints: snapshot.rawStructuredHints ?? {},
        rawTitle: snapshot.title,
        rawPriceText: snapshot.priceText,
        rawStockText: snapshot.stockText,
        rawDescription: snapshot.metaDescription,
        extractionConfidence: confidence,
        extractionWarnings: warnings,
        lastImportedAt: new Date().toISOString(),
        tenantId
      }
    },
    confidence,
    warnings
  };
}

export function normalizeTaobaoUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    url.hash = "";
    const id = url.searchParams.get("id") ?? extractTaobaoItemId(value);
    if (id !== null) {
      return `https://item.taobao.com/item.htm?id=${encodeURIComponent(id)}`;
    }
    return url.toString();
  } catch {
    return null;
  }
}

export function extractTaobaoItemId(value: string): string | null {
  try {
    const id = new URL(value).searchParams.get("id");
    return id !== null && id.trim().length > 0 ? id.trim() : null;
  } catch {
    const matched = /(?:id=|itemId=)(\d+)/.exec(value);
    return matched?.[1] ?? null;
  }
}

export function isTaobaoItemUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return /(^|\.)(taobao|tmall)\.com$/.test(url.hostname) && extractTaobaoItemId(value) !== null;
  } catch {
    return false;
  }
}

async function requireProfileDir(path: string | undefined): Promise<string> {
  if (path === undefined) {
    throw new ProductImportControlledError("taobao_profile_missing", "未配置 ITEM_SCRAPE_USER_DATA_DIR，无法使用服务端淘宝登录态");
  }

  try {
    await access(path);
  } catch {
    throw new ProductImportControlledError(
      "taobao_profile_missing",
      "ITEM_SCRAPE_USER_DATA_DIR 不存在或不可读，请在服务端重新准备淘宝登录态"
    );
  }

  return path;
}

function buildPlaceholderProduct(
  sourceUrl: string,
  itemId: string,
  jobId: string,
  tenantId: string,
  extraWarnings: string[] = []
): ProductInput {
  const now = new Date().toISOString();
  return {
    id: `taobao-${itemId}`,
    category: "other_products",
    name: `淘宝商品 ${itemId}`,
    spec: itemId,
    description: "由淘宝单品 URL 生成的低置信度候选商品，请在后台维护页补全。",
    price: "",
    stock: "",
    status: "active",
    sortOrder: 0,
    attributes: {
      sourcePlatform: "taobao",
      sourceUrl,
      sourceJobId: jobId,
      itemId,
      extractionConfidence: "low",
      extractionWarnings: ["未执行页面详情抽取", ...extraWarnings],
      lastImportedAt: now,
      tenantId
    }
  };
}

function buildPreviewItem(
  product: ProductInput,
  confidence: ProductImportConfidence,
  warnings: string[],
  sourceUrl: string
): ProductImportPreviewItemInput {
  const parsed = productInputSchema.parse(product);
  return {
    productId: parsed.id,
    action: "create",
    confidence,
    product: parsed,
    existingProduct: null,
    diff: {},
    warnings,
    sourceUrl
  };
}

function cleanTitle(value: string): string {
  return compactText(value)
    .replace(/[-_]?淘宝网.*$/i, "")
    .replace(/[-_]?天猫.*$/i, "")
    .replace(/\s*价格\s*$/i, "")
    .replace(/[\s\-_｜|]+$/g, "")
    .slice(0, 120);
}

function normalizeProductTitle(value: string): string {
  const title = cleanTitle(value);
  return /^(登录|淘宝登录|安全验证|验证码|访问受限)$/.test(title) ? "" : title;
}

function normalizePriceText(value: string): string {
  const text = compactText(value);
  const matched = /[¥￥]\s*\d+(?:\.\d+)?(?:\s*[-~至]\s*[¥￥]?\s*\d+(?:\.\d+)?)?\s*(?:起)?/.exec(text);
  return compactText(matched?.[0] ?? text).slice(0, 80);
}

function normalizeStockText(value: string): string {
  const text = compactText(value);
  const matched = /(?:库存|现货|有货|缺货|库存紧张).{0,40}/.exec(text);
  return compactText(matched?.[0] ?? text).slice(0, 80);
}

function buildDescription(snapshot: TaobaoPageSnapshot, safeFacts: Array<{ key: string; value: string }>): string {
  const factSummary = safeFacts.slice(0, 8).map((fact) => `${fact.key}: ${fact.value}`).join("；");
  const description = compactText([snapshot.subtitle, snapshot.metaDescription, factSummary]
    .filter((value) => value.length > 0)
    .join("。"));
  return description.slice(0, 500);
}

function mergeImages(snapshot: TaobaoPageSnapshot): string[] {
  const mediaDescImages = snapshot.media?.descImages.map((image) => image.url) ?? [];
  const mediaMainImages = snapshot.media?.mainImages ?? [];
  return Array.from(new Set([
    ...mediaMainImages,
    ...mediaDescImages,
    ...snapshot.mainImages,
    ...snapshot.descImages,
    ...snapshot.images
  ]));
}

function buildMedia(snapshot: TaobaoPageSnapshot): { mainImages: string[]; descImages: Array<{ url: string; label?: string }> } {
  return {
    mainImages: snapshot.media?.mainImages.length ? snapshot.media.mainImages : snapshot.mainImages,
    descImages: snapshot.media?.descImages.length
      ? snapshot.media.descImages
      : snapshot.descImages.map((url) => ({ url }))
  };
}

function inferSpec(
  detailAttributes: Record<string, string>,
  skuOptions: string[],
  skuDetails: Array<{ options: Array<{ value: string }> }>,
  itemId: string
): string {
  const keys = ["型号", "规格", "产品型号", "颜色分类", "套餐类型"];
  for (const key of keys) {
    const value = detailAttributes[key];
    if (value !== undefined && value.trim().length > 0) return compactText(value).slice(0, 120);
  }

  const skuDetailText = compactText(skuDetails.flatMap((sku) => sku.options.map((option) => option.value)).join(" / "));
  if (skuDetailText.length > 0) return skuDetailText.slice(0, 120);

  const skuText = compactText(skuOptions.join(" / "));
  return skuText.length > 0 ? skuText.slice(0, 120) : itemId;
}

function collectFactCandidates(
  snapshot: TaobaoPageSnapshot,
  detailAttributes: Record<string, string>,
  title: string
): ProductFactInput[] {
  const facts: ProductFactInput[] = [...(snapshot.facts ?? [])];
  if (title.length > 0) facts.push({ key: "商品标题", value: title, source: "structured", confidence: "high" });
  if (snapshot.seller?.shopName !== undefined) {
    facts.push({ key: "店铺名", value: snapshot.seller.shopName, source: "structured", confidence: "high" });
  }

  for (const [key, value] of Object.entries(detailAttributes)) {
    facts.push({ key, value, source: "dom", confidence: "medium" });
  }

  return facts;
}

function normalizeSkuDetails(details: TaobaoPageSnapshot["skuDetails"]): TaobaoPageSnapshot["skuDetails"] {
  return details
    .map((detail) => ({
      ...detail,
      price: detail.price === undefined ? undefined : normalizePriceText(detail.price),
      promotionPrice: detail.promotionPrice === undefined ? undefined : normalizePriceText(detail.promotionPrice),
      quantityText: detail.quantityText === undefined ? undefined : compactText(detail.quantityText),
      available: detail.available && detail.quantity !== 0 && !/无货|缺货|已售罄|暂时售罄|卖光|下架/.test(detail.quantityText ?? "")
    }))
    .filter((detail) => detail.skuId.length > 0);
}

function aggregatePrice(fallback: string, skuDetails: TaobaoPageSnapshot["skuDetails"]): string {
  const prices = skuDetails
    .map((detail) => detail.promotionPrice || detail.price || "")
    .map(parsePriceNumber)
    .filter((value): value is number => value !== null);
  if (prices.length === 0) return normalizePriceText(fallback);

  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? `￥${formatPrice(min)}` : `￥${formatPrice(min)}-${formatPrice(max)}`;
}

function aggregateStock(fallback: string, skuDetails: TaobaoPageSnapshot["skuDetails"]): string {
  if (skuDetails.length === 0) return normalizeStockText(fallback);
  if (skuDetails.length === 1) {
    const detail = skuDetails[0];
    if (detail === undefined) return normalizeStockText(fallback);
    if (detail.quantity !== undefined) return `${detail.quantity} 件${detail.available ? "有货" : "无货"}`;
    return detail.quantityText ?? (detail.available ? "有货" : "无货");
  }

  const availableCount = skuDetails.filter((detail) => detail.available).length;
  const unavailableCount = skuDetails.length - availableCount;
  return `${availableCount} 款有货，${unavailableCount} 款无货`;
}

function parsePriceNumber(value: string): number | null {
  const matched = /\d+(?:\.\d+)?/.exec(value.replace(/,/g, ""));
  if (matched === null) return null;
  const parsed = Number(matched[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatPrice(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function normalizeDetailAttributes(base: Record<string, string>, visibleText: string): Record<string, string> {
  const result: Record<string, string> = { ...base };
  const text = compactText(visibleText);
  addMatchedAttribute(result, "颜色分类", text, /颜色分类\s+(.+?)(?:图文详情|数量|立即购买|收藏|合并下单|规则协议|$)/);
  addMatchedAttribute(result, "发货", text, /(\d+小时内发货|\d+天内发货)/);
  addMatchedAttribute(result, "销量", text, /(已售\s*\d+)/);
  addMatchedAttribute(result, "运费", text, /(快递[:：]\s*\d+(?:\.\d+)?)/);
  return Object.fromEntries(Object.entries(result).filter(([, value]) => compactText(value).length > 0));
}

function addMatchedAttribute(result: Record<string, string>, key: string, text: string, pattern: RegExp): void {
  if (result[key] !== undefined) return;
  const matched = pattern.exec(text);
  if (matched?.[1] !== undefined) result[key] = compactText(matched[1]).slice(0, 240);
}

function normalizeSkuOptions(values: string[], detailAttributes: Record<string, string>): string[] {
  const colorClass = detailAttributes["颜色分类"] ?? "";
  const candidates = colorClass.length > 0 ? colorClass.split(/[,，]/) : values;
  const cleaned = candidates
    .map((value) => compactText(value).replace(/^(颜色分类|切换大图模式)/, ""))
    .map((value) => value.replace(/(推荐)?数量有货.*$/, ""))
    .filter((value) => value.length >= 2 && value.length <= 80 && !/图文详情|用户评价|参数信息/.test(value));
  return Array.from(new Set(cleaned)).slice(0, 30);
}

function collectSnapshotWarnings(snapshot: TaobaoPageSnapshot, title: string, price: string, stock: string): string[] {
  const warnings: string[] = [];
  const titleSignal = cleanTitle(snapshot.title);
  const pageSignals = `${snapshot.title} ${snapshot.visibleText}`;
  if (/验证码|滑块|安全验证|访问受限|请登录|登录后/.test(pageSignals) || titleSignal === "登录") {
    warnings.push("页面可能触发登录、验证码或风控提示");
  }
  if (title.length === 0) warnings.push("详情页未抽取到商品标题");
  if (price.length === 0) warnings.push("详情页未抽取到明确价格");
  if (stock.length === 0) warnings.push("详情页未抽取到明确库存");
  if (mergeImages(snapshot).length === 0) warnings.push("详情页未抽取到商品图片");
  return warnings;
}

function buildAliases(title: string): string[] {
  const normalized = compactText(title);
  if (normalized.length === 0) return [];
  const parts = normalized.split(/[\s/，,｜|【】()（）]+/).filter((part) => part.length >= 2 && part.length <= 32);
  return Array.from(new Set([normalized, ...parts])).slice(0, 12);
}

function buildTags(title: string, detailAttributes: Record<string, string>): string[] {
  const candidates = [title, ...Object.values(detailAttributes)].join(" ");
  const tags = ["淘宝导入"];
  if (/电压|电流|万用表|表头/.test(candidates)) tags.push("仪表");
  if (/驱动|LED|LD|TEC/i.test(candidates)) tags.push("驱动器");
  if (/探头|线圈|传感器/.test(candidates)) tags.push("传感器");
  return Array.from(new Set(tags));
}

function compactText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "未知错误";
}
