import "dotenv/config";

import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "patchright";
import { z } from "zod";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");
const defaultSourcesFile = path.join(projectRoot, "etc/goodchip/product-sources.json");

const categorySchema = z.object({
  label: z.string().min(1),
  category: z.string().min(1).optional(),
  url: z.string().url()
});

const productSourcesSchema = z.object({
  type: z.literal("taobao").default("taobao"),
  url: z.string().url().optional(),
  USER_DATA_DIR: z.string().min(1).optional(),
  HEADLESS: z.boolean().optional(),
  userDataDir: z.string().min(1).optional(),
  headless: z.boolean().optional(),
  timeoutMs: z.number().int().positive().optional(),
  shopName: z.string().min(1),
  shopUrl: z.string().url().optional(),
  sourcePlatform: z.literal("taobao").optional(),
  categories: z.array(categorySchema).default([]),
  itemUrls: z.array(z.string().url()).default([]),
  limits: z.object({
    maxCategoryPages: z.number().int().positive().default(6),
    maxItems: z.number().int().positive().default(80),
    pageTimeoutMs: z.number().int().positive().default(30_000)
  }).default({}),
  output: z.object({
    generatedFile: z.string().min(1).default("etc/goodchip/products.generated.json"),
    applyFile: z.string().min(1).default("etc/goodchip/products.json")
  }).default({})
}).transform((value, context) => {
  const shopUrl = value.shopUrl ?? value.url;
  if (shopUrl === undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "必须配置 shopUrl 或 url"
    });

    return z.NEVER;
  }

  const userDataDir = value.userDataDir ?? value.USER_DATA_DIR;
  const headless = value.headless ?? value.HEADLESS;

  return {
    type: "taobao" as const,
    url: value.url ?? shopUrl,
    shopName: value.shopName,
    shopUrl,
    sourcePlatform: "taobao" as const,
    categories: value.categories,
    itemUrls: value.itemUrls,
    limits: value.limits,
    output: value.output,
    ...(userDataDir !== undefined ? { userDataDir } : {}),
    ...(headless !== undefined ? { headless } : {}),
    ...(value.timeoutMs !== undefined ? { timeoutMs: value.timeoutMs } : {})
  };
});

const productInputSchema = z.object({
  id: z.string().min(1),
  category: z.string().min(1),
  name: z.string().min(1),
  spec: z.string().min(1),
  description: z.string().min(1),
  price: z.string().min(1),
  stock: z.string().min(1),
  status: z.string().min(1),
  sortOrder: z.number().int(),
  attributes: z.record(z.unknown())
});

const productsFileSchema = z.object({
  source: z.object({
    shopName: z.string().min(1),
    shopUrl: z.string().url(),
    sourcePlatform: z.literal("taobao"),
    fetchedAt: z.string().datetime(),
    extractionStatus: z.enum(["complete", "partial", "failed"]),
    evidence: z.array(z.string()),
    limitations: z.array(z.string())
  }),
  products: z.array(productInputSchema).min(1)
});

const cleanerProductSchema = productInputSchema.extend({
  attributes: z.record(z.unknown())
});

type ProductSources = z.infer<typeof productSourcesSchema>;
type ProductInput = z.infer<typeof productInputSchema>;

type CliOptions = {
  apply: boolean;
  validateConfig: boolean;
  sourcesFile: string;
};

type ScrapeEnv = {
  userDataDir: string;
  headless: boolean;
  timeoutMs: number;
  cleaner?: {
    model: string;
    baseURL: string;
    apiKey: string;
    timeoutMs: number;
  };
};

type RawProduct = {
  url: string;
  itemId: string;
  sourceCategory?: string;
  pageTitle: string;
  heading: string;
  visibleText: string;
  priceText: string;
  stockText: string;
  skuOptions: string[];
  detailAttributes: string[];
  images: string[];
};

type ProductUrlCandidate = {
  url: string;
  sourceCategory?: string;
};

type ScrapeResult = {
  rawProducts: RawProduct[];
  limitations: string[];
};

const categoryRules = [
  {
    category: "himeter_voltage_current_meter",
    label: "HiMeter电压电流计",
    terms: ["himeter", "vi", "电压", "电流", "温度计", "电压电流计", "屏显"]
  },
  {
    category: "tec_temperature_control_driver",
    label: "TEC控温驱动",
    terms: ["tec", "温控", "控温", "制冷片", "温控器", "temperature controller"]
  },
  {
    category: "led_ld_driver",
    label: "LED和LD驱动器",
    terms: ["led", "ld", "激光", "恒流", "驱动", "laser diode"]
  },
  {
    category: "rogowski_current_probe",
    label: "罗氏线圈电流探头",
    terms: ["罗氏", "rogowski", "电流探头", "电流探棒", "线圈"]
  },
  {
    category: "gan_lidar_related",
    label: "GaN和激光雷达相关",
    terms: ["gan", "氮化镓", "lidar", "激光雷达"]
  },
  {
    category: "pulse_source",
    label: "脉冲源",
    terms: ["脉冲", "pulse", "trigger", "触发"]
  },
  {
    category: "digital_power_supply",
    label: "大功率数字电源",
    terms: ["数字电源", "电源", "power supply", "供电"]
  }
] as const;

function parseCliOptions(argv: string[]): CliOptions {
  let sourcesFile = defaultSourcesFile;
  let apply = false;
  let validateConfig = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--apply") {
      apply = true;
      continue;
    }

    if (arg === "--validate-config") {
      validateConfig = true;
      continue;
    }

    if (arg === "--sources") {
      const nextValue = argv[index + 1];
      if (nextValue === undefined || nextValue.length === 0) {
        throw new Error("--sources 需要提供配置文件路径");
      }
      sourcesFile = resolveProjectPath(nextValue);
      index += 1;
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    }

    throw new Error(`未知参数：${arg}`);
  }

  return { apply, validateConfig, sourcesFile };
}

function printUsage(): void {
  console.log([
    "用法：tsx etc/scrape-products.ts [--apply] [--validate-config] [--sources path]",
    "",
    "环境变量：",
    "  GOODCHIP_SCRAPE_USER_DATA_DIR   必填，已登录淘宝的浏览器用户数据目录",
    "  GOODCHIP_SCRAPE_HEADLESS         可选，默认 true，设置 false 可打开浏览器窗口",
    "  GOODCHIP_SCRAPE_TIMEOUT_MS       可选，默认 30000",
    "  PRODUCT_CLEANER_MODEL            可选，和 BASE_URL/API_KEY 同时配置时启用 AI 清洗",
    "  PRODUCT_CLEANER_BASE_URL         可选，OpenAI-compatible base URL",
    "  PRODUCT_CLEANER_API_KEY          可选，OpenAI-compatible API key",
    "  PRODUCT_CLEANER_TIMEOUT_MS       可选，默认 15000"
  ].join("\n"));
}

function resolveProjectPath(value: string): string {
  return path.isAbsolute(value) ? value : path.resolve(projectRoot, value);
}

function assertAllowedOutputPaths(generatedFile: string, applyFile: string): void {
  const goodchipDir = path.join(projectRoot, "etc/goodchip");
  const expectedApplyFile = path.join(goodchipDir, "products.json");
  const resolvedGeneratedFile = path.resolve(generatedFile);
  const resolvedApplyFile = path.resolve(applyFile);

  if (resolvedApplyFile !== expectedApplyFile) {
    throw new Error(`--apply 只允许覆盖 ${expectedApplyFile}，当前配置为 ${resolvedApplyFile}`);
  }

  if (!resolvedGeneratedFile.startsWith(`${goodchipDir}${path.sep}`)) {
    throw new Error(`候选文件必须写入 ${goodchipDir} 目录内，当前配置为 ${resolvedGeneratedFile}`);
  }

  if (resolvedGeneratedFile === resolvedApplyFile) {
    throw new Error("候选文件不能和正式 products.json 使用同一路径");
  }
}

async function readSources(filePath: string): Promise<ProductSources> {
  const raw = await readFile(filePath, "utf8");
  return productSourcesSchema.parse(JSON.parse(raw));
}

async function loadEnv(sources: ProductSources): Promise<ScrapeEnv> {
  const userDataDir = sources.userDataDir;
  if (userDataDir === undefined || userDataDir.length === 0) {
    throw new Error("USER_DATA_DIR 未设置，脚本只读取服务端预登录浏览器目录");
  }

  const resolvedUserDataDir = resolveProjectPath(userDataDir);
  const userDataStat = await stat(resolvedUserDataDir).catch(() => undefined);
  if (userDataStat === undefined || !userDataStat.isDirectory()) {
    throw new Error(`USER_DATA_DIR 不存在或不是目录：${resolvedUserDataDir}`);
  }

  const cleaner = parseCleanerEnv();

  return {
    userDataDir: resolvedUserDataDir,
    headless: sources.headless ?? true,
    timeoutMs: sources.timeoutMs ?? sources.limits.pageTimeoutMs,
    ...(cleaner !== undefined ? { cleaner } : {})
  };
}

function parseCleanerEnv(): ScrapeEnv["cleaner"] {
  const model = process.env.PRODUCT_CLEANER_MODEL;
  const baseURL = process.env.PRODUCT_CLEANER_BASE_URL;
  const apiKey = process.env.PRODUCT_CLEANER_API_KEY;

  if (model === undefined || model.length === 0 || baseURL === undefined || baseURL.length === 0) {
    return undefined;
  }

  if (apiKey === undefined || apiKey.length === 0) {
    return undefined;
  }

  return {
    model,
    baseURL,
    apiKey,
    timeoutMs: parsePositiveInt(process.env.PRODUCT_CLEANER_TIMEOUT_MS, 15_000)
  };
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.length === 0) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function scrapeProducts(sources: ProductSources, env: ScrapeEnv): Promise<ScrapeResult> {
  const context = await chromium.launchPersistentContext(env.userDataDir, {
    headless: env.headless,
    timeout: env.timeoutMs,
    viewport: { width: 1440, height: 1000 }
  });

  try {
    const page = await context.newPage();
    page.setDefaultTimeout(env.timeoutMs);
    page.setDefaultNavigationTimeout(env.timeoutMs);

    await gotoPage(page, sources.shopUrl, env.timeoutMs);
    await assertAccessibleTaobaoPage(page, sources.shopUrl);

    const discovered = await discoverItemUrls(page, sources, env.timeoutMs);
    const configured = sources.itemUrls.map((url) => ({ url }));
    const uniqueUrls = dedupeUrls([...configured, ...discovered.urls]).slice(0, sources.limits.maxItems);
    const rawProducts: RawProduct[] = [];
    const limitations = [...discovered.limitations];

    for (const [index, candidate] of uniqueUrls.entries()) {
      try {
        console.log(`[scrape] 抓取商品 ${index + 1}/${uniqueUrls.length}: ${candidate.url}`);
        await gotoPage(page, candidate.url, env.timeoutMs);
        await assertAccessibleTaobaoPage(page, candidate.url);
        rawProducts.push(await extractRawProduct(page, candidate.url, candidate.sourceCategory));
      } catch (error) {
        const message = `商品详情抓取失败：${candidate.url}：${formatError(error)}`;
        limitations.push(message);
        console.error(`[scrape] ${message}`, error);
      }
    }

    return { rawProducts, limitations };
  } finally {
    await context.close();
  }
}

async function gotoPage(page: Page, url: string, timeoutMs: number): Promise<void> {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  await page.waitForLoadState("networkidle", { timeout: Math.min(timeoutMs, 10_000) }).catch(() => undefined);
}

async function assertAccessibleTaobaoPage(page: Page, sourceUrl: string): Promise<void> {
  const pageUrl = page.url();
  const title = await page.title().catch(() => "");
  const bodyText = await page.locator("body").innerText({ timeout: 3_000 }).catch(() => "");
  const riskText = `${pageUrl}\n${title}\n${bodyText.slice(0, 2_000)}`.toLowerCase();

  if (pageUrl.includes("login.taobao.com") || pageUrl.includes("login.tmall.com")) {
    throw new Error(`淘宝登录态失效：${sourceUrl}`);
  }

  if (riskText.includes("验证码") || riskText.includes("安全检测") || riskText.includes("滑块")) {
    throw new Error(`淘宝页面触发验证码或风控：${sourceUrl}`);
  }
}

async function discoverItemUrls(
  page: Page,
  sources: ProductSources,
  timeoutMs: number
): Promise<{ urls: ProductUrlCandidate[]; limitations: string[] }> {
  const entries = sources.categories.slice(0, sources.limits.maxCategoryPages);
  const urls: ProductUrlCandidate[] = [];
  const limitations: string[] = [];

  for (const entry of entries) {
    try {
      console.log(`[scrape] 扫描分类：${entry.label}`);
      await gotoPage(page, entry.url, timeoutMs);
      await assertAccessibleTaobaoPage(page, entry.url);
      const collectedUrls = await collectItemUrls(page);
      urls.push(...collectedUrls.map((url) => createProductUrlCandidate(url, entry.category)));
    } catch (error) {
      const message = `分类入口抓取失败：${entry.label} ${entry.url}：${formatError(error)}`;
      limitations.push(message);
      console.error(`[scrape] ${message}`, error);
    }
  }

  return { urls, limitations };
}

async function collectItemUrls(page: Page): Promise<string[]> {
  const currentUrl = page.url();
  const rawUrls = await page.$$eval("a[href]", (anchors) => anchors.map((anchor) => anchor.getAttribute("href") ?? ""));

  return rawUrls
    .map((url) => normalizeItemUrl(url, currentUrl))
    .filter((url): url is string => url !== undefined);
}

function normalizeItemUrl(value: string, baseUrl: string): string | undefined {
  try {
    const url = new URL(value, baseUrl);
    const host = url.hostname.toLowerCase();
    const isTaobaoItem = host.endsWith("taobao.com") && url.pathname.includes("item");
    const isTmallItem = host.endsWith("tmall.com") && url.pathname.includes("item");

    if (!isTaobaoItem && !isTmallItem) {
      return undefined;
    }

    const itemId = url.searchParams.get("id");
    if (itemId === null || itemId.length === 0) {
      return undefined;
    }

    return `https://${url.hostname}${url.pathname}?id=${itemId}`;
  } catch {
    return undefined;
  }
}

function dedupeUrls(values: ProductUrlCandidate[]): ProductUrlCandidate[] {
  const seen = new Set<string>();
  const results: ProductUrlCandidate[] = [];

  for (const value of values) {
    const normalized = normalizeItemUrl(value.url, "https://goodchip.taobao.com") ?? value.url;
    if (seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    results.push(createProductUrlCandidate(normalized, value.sourceCategory));
  }

  return results;
}

function createProductUrlCandidate(url: string, sourceCategory?: string): ProductUrlCandidate {
  return sourceCategory !== undefined ? { url, sourceCategory } : { url };
}

async function extractRawProduct(page: Page, url: string, sourceCategory?: string): Promise<RawProduct> {
  const extracted = await page.evaluate(() => {
    const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
    const textFromSelectors = (selectors: string[]) => selectors
      .flatMap((selector) => Array.from(document.querySelectorAll(selector)))
      .map((element) => clean(element.textContent))
      .filter((value, index, array) => value.length > 0 && array.indexOf(value) === index)
      .slice(0, 80);

    const heading = clean(
      document.querySelector("h1")?.textContent
        ?? document.querySelector("[class*='title']")?.textContent
        ?? document.querySelector("[class*='Title']")?.textContent
    );

    const images = Array.from(document.querySelectorAll("img[src]"))
      .map((image) => image.getAttribute("src") ?? "")
      .map((src) => src.startsWith("//") ? `https:${src}` : src)
      .filter((src, index, array) => /^https?:\/\//.test(src) && array.indexOf(src) === index)
      .slice(0, 20);

    const detailAttributes = [
      ...textFromSelectors(["table tr", "dl", "li", "[class*='prop']", "[class*='Prop']"]),
    ].slice(0, 80);

    return {
      pageTitle: clean(document.title),
      heading,
      visibleText: clean(document.body?.innerText).slice(0, 20_000),
      priceText: textFromSelectors(["[class*='price']", "[class*='Price']", ".tb-rmb-num", ".tm-price"])
        .join(" | ")
        .slice(0, 1_000),
      stockText: textFromSelectors(["[class*='stock']", "[class*='Stock']", "[class*='quantity']", "[class*='Quantity']"])
        .join(" | ")
        .slice(0, 1_000),
      skuOptions: textFromSelectors(["[class*='sku']", "[class*='Sku']", ".J_TSaleProp", ".tb-sku"])
        .slice(0, 60),
      detailAttributes,
      images
    };
  });

  return {
    url,
    itemId: extractItemId(url),
    ...(sourceCategory !== undefined ? { sourceCategory } : {}),
    ...extracted
  };
}

function extractItemId(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.searchParams.get("id") ?? stableHash(url);
  } catch {
    return stableHash(url);
  }
}

async function buildProducts(
  sources: ProductSources,
  env: ScrapeEnv,
  rawProducts: RawProduct[]
): Promise<{ products: ProductInput[]; limitations: string[] }> {
  const products: ProductInput[] = [];
  const limitations: string[] = [];

  for (const [index, raw] of rawProducts.entries()) {
    const ruleProduct = buildRuleProduct(raw, index + 1);
    const cleanedProduct = env.cleaner !== undefined
      ? await cleanProductWithLlm(env.cleaner, raw, ruleProduct)
      : ruleProduct;

    const parsed = productInputSchema.safeParse(cleanedProduct);
    if (parsed.success) {
      products.push(parsed.data);
      continue;
    }

    limitations.push(`${raw.url} 生成结果未通过 schema 校验：${parsed.error.message}`);
  }

  if (products.length === 0) {
    limitations.push("未生成任何有效商品，禁止覆盖正式 products.json。");
  }

  if (env.cleaner === undefined) {
    limitations.push("未配置 PRODUCT_CLEANER_*，本次仅使用确定性规则清洗。");
  }

  if (rawProducts.length === 0) {
    limitations.push("未从配置入口发现或成功抓取商品详情页。");
  }

  return { products, limitations };
}

function buildRuleProduct(raw: RawProduct, sortOrder: number): ProductInput {
  const text = [raw.heading, raw.pageTitle, raw.visibleText, raw.detailAttributes.join(" "), raw.skuOptions.join(" ")]
    .join("\n");
  const mapped = mapCategory(text, raw.sourceCategory);
  const name = normalizeProductName(raw.heading || raw.pageTitle || `淘宝商品 ${raw.itemId}`);
  const aliases = buildAliases(text, mapped.label, name);
  const tags = buildTags(text, mapped.label);
  const price = extractPrice(raw.priceText || raw.visibleText);
  const stock = extractStock(raw.stockText || raw.visibleText);
  const warnings = buildExtractionWarnings(raw, price, stock);
  const description = buildDescription(name, mapped.label, raw.detailAttributes, raw.skuOptions);

  return {
    id: `taobao-${raw.itemId}`,
    category: mapped.category,
    name,
    spec: buildSpec(mapped.label, raw.skuOptions, raw.detailAttributes),
    description,
    price,
    stock,
    status: "active",
    sortOrder: sortOrder * 10,
    attributes: {
      sourcePlatform: "taobao",
      sourceUrl: raw.url,
      itemId: raw.itemId,
      images: raw.images,
      skuOptions: raw.skuOptions,
      detailAttributes: raw.detailAttributes,
      aliases,
      aliasesText: aliases.join(" "),
      tags,
      tagsText: tags.join(" "),
      rawPriceText: raw.priceText,
      rawStockText: raw.stockText,
      pageTitle: raw.pageTitle,
      extractionConfidence: warnings.length > 0 ? "medium" : "high",
      extractionWarnings: warnings
    }
  };
}

function mapCategory(text: string, fallbackCategory?: string): { category: string; label: string } {
  const lowerText = text.toLowerCase();

  for (const rule of categoryRules) {
    if (rule.terms.some((term) => lowerText.includes(term.toLowerCase()))) {
      return { category: rule.category, label: rule.label };
    }
  }

  const fallbackRule = categoryRules.find((rule) => rule.category === fallbackCategory);
  if (fallbackRule !== undefined) {
    return { category: fallbackRule.category, label: fallbackRule.label };
  }

  return { category: "other_products", label: "其他产品" };
}

function normalizeProductName(value: string): string {
  return value
    .replace(/[-_]?淘宝网.*$/i, "")
    .replace(/[-_]?天猫.*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120) || "GoodChip 淘宝商品";
}

function buildAliases(text: string, categoryLabel: string, name: string): string[] {
  const values = new Set<string>([categoryLabel, name]);

  for (const rule of categoryRules) {
    for (const term of rule.terms) {
      if (text.toLowerCase().includes(term.toLowerCase())) {
        values.add(term);
      }
    }
  }

  return Array.from(values).filter((value) => value.length > 0).slice(0, 20);
}

function buildTags(text: string, categoryLabel: string): string[] {
  const values = new Set<string>([categoryLabel]);

  for (const rule of categoryRules) {
    for (const term of rule.terms) {
      if (text.toLowerCase().includes(term.toLowerCase())) {
        values.add(term);
      }
    }
  }

  return Array.from(values).filter((value) => value.length > 0).slice(0, 20);
}

function extractPrice(text: string): string {
  const match = text.match(/(?:¥|￥)\s*\d[\d.,]*(?:\s*[-~至]\s*(?:¥|￥)?\s*\d[\d.,]*)?/);
  return match?.[0]?.replace(/\s+/g, " ").trim() ?? "待商家确认";
}

function extractStock(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const stockMatch = cleaned.match(/(?:库存|有货|现货|余量|剩余|数量)[^，。；;|]{0,30}/);
  return stockMatch?.[0]?.trim() ?? "待商家确认";
}

function buildExtractionWarnings(raw: RawProduct, price: string, stock: string): string[] {
  const warnings: string[] = [];

  if (raw.heading.length === 0 && raw.pageTitle.length === 0) {
    warnings.push("页面标题为空，商品名称使用兜底值。");
  }

  if (price === "待商家确认") {
    warnings.push("页面未抽取到明确价格。");
  }

  if (stock === "待商家确认") {
    warnings.push("页面未抽取到明确库存。");
  }

  return warnings;
}

function buildSpec(categoryLabel: string, skuOptions: string[], detailAttributes: string[]): string {
  const candidate = [...skuOptions, ...detailAttributes]
    .map((value) => value.replace(/\s+/g, " ").trim())
    .find((value) => value.length > 0 && value.length <= 160);

  return candidate !== undefined ? `${categoryLabel} / ${candidate}` : categoryLabel;
}

function buildDescription(name: string, categoryLabel: string, detailAttributes: string[], skuOptions: string[]): string {
  const details = [...detailAttributes, ...skuOptions]
    .map((value) => value.replace(/\s+/g, " ").trim())
    .filter((value) => value.length > 0)
    .slice(0, 3)
    .join("；");

  if (details.length === 0) {
    return `${name}，属于${categoryLabel}，具体价格、库存和关键参数建议下单前向商家确认。`;
  }

  return `${name}，属于${categoryLabel}。页面参数摘要：${details}`.slice(0, 500);
}

async function cleanProductWithLlm(
  config: NonNullable<ScrapeEnv["cleaner"]>,
  raw: RawProduct,
  baseProduct: ProductInput
): Promise<ProductInput> {
  const url = `${config.baseURL.replace(/\/+$/, "")}/chat/completions`;
  const prompt = [
    "请把淘宝商品页抽取结果清洗为客服检索使用的 ProductInput JSON。",
    "只返回 JSON，不要 Markdown。不要编造价格、库存、型号；不明确时写“待商家确认”。",
    "aliases/tags 需要同时放在 attributes.aliases、attributes.tags、attributes.aliasesText、attributes.tagsText。",
    JSON.stringify({ raw, baseProduct }, null, 2)
  ].join("\n");

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "system", content: "你是严谨的商品数据清洗器，只输出符合 schema 的 JSON。" },
          { role: "user", content: prompt }
        ],
        temperature: 0.1
      }),
      signal: AbortSignal.timeout(config.timeoutMs)
    });

    const rawText = await response.text();
    if (!response.ok) {
      console.error("[cleaner] 请求失败:", response.status, rawText.slice(0, 300));
      return markCleanerFallback(baseProduct, "AI 清洗接口请求失败，已使用规则结果。");
    }

    const payload = JSON.parse(rawText) as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content?.trim();
    if (content === undefined || content.length === 0) {
      return markCleanerFallback(baseProduct, "AI 清洗返回为空，已使用规则结果。");
    }

    const jsonText = stripJsonFence(content);
    const cleaned = cleanerProductSchema.parse(JSON.parse(jsonText));

    return {
      ...cleaned,
      attributes: {
        ...baseProduct.attributes,
        ...cleaned.attributes
      }
    };
  } catch (error) {
    console.error("[cleaner] 调用异常，已降级为规则结果:", error);
    return markCleanerFallback(baseProduct, "AI 清洗异常，已使用规则结果。");
  }
}

function stripJsonFence(value: string): string {
  return value
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
}

function markCleanerFallback(product: ProductInput, warning: string): ProductInput {
  const previousWarnings = Array.isArray(product.attributes.extractionWarnings)
    ? product.attributes.extractionWarnings
    : [];

  return {
    ...product,
    attributes: {
      ...product.attributes,
      extractionConfidence: "medium",
      extractionWarnings: [...previousWarnings, warning]
    }
  };
}

function buildProductsFile(
  sources: ProductSources,
  products: ProductInput[],
  limitations: string[]
): z.infer<typeof productsFileSchema> | { source: unknown; products: ProductInput[] } {
  return {
    source: {
      shopName: sources.shopName,
      shopUrl: sources.shopUrl,
      sourcePlatform: sources.sourcePlatform,
      fetchedAt: new Date().toISOString(),
      extractionStatus: products.length === 0 ? "failed" : limitations.length > 0 ? "partial" : "complete",
      evidence: [
        `配置入口：${sources.shopUrl}`,
        `分类入口数量：${sources.categories.length}`,
        `固定商品入口数量：${sources.itemUrls.length}`
      ],
      limitations
    },
    products
  };
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function stableHash(value: string): string {
  return createHash("sha1").update(value).digest("hex").slice(0, 12);
}

async function main(): Promise<void> {
  const options = parseCliOptions(process.argv.slice(2));
  const sources = await readSources(options.sourcesFile);
  const generatedFile = resolveProjectPath(sources.output.generatedFile);
  const applyFile = resolveProjectPath(sources.output.applyFile);

  assertAllowedOutputPaths(generatedFile, applyFile);

  if (options.validateConfig) {
    console.log(`[scrape] 配置校验通过：${options.sourcesFile}`);
    return;
  }

  const env = await loadEnv(sources);
  const { rawProducts, limitations: scrapeLimitations } = await scrapeProducts(sources, env);
  const { products, limitations: productLimitations } = await buildProducts(sources, env, rawProducts);
  const limitations = [...scrapeLimitations, ...productLimitations];
  const productsFile = buildProductsFile(sources, products, limitations);

  await writeJson(generatedFile, productsFile);
  console.log(`[scrape] 已写入候选文件：${generatedFile}`);

  const validation = productsFileSchema.safeParse(productsFile);
  if (!validation.success) {
    throw new Error(`候选 products.json 未通过 schema 校验，禁止 apply：${validation.error.message}`);
  }

  if (!options.apply) {
    console.log("[scrape] 未传 --apply，正式 products.json 未覆盖。");
    return;
  }

  await copyFile(generatedFile, applyFile);
  console.log(`[scrape] 已覆盖正式文件：${applyFile}`);
}

main().catch((error) => {
  console.error("[scrape] 失败:", error);
  process.exit(1);
});
