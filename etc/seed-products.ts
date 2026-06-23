import { readFile } from "node:fs/promises";
import { createDatabase } from "../src/db/drizzle.js";
import { products } from "../src/db/schema/index.js";

const TENANT_ID = process.env.TENANT_ID ?? "default";
const PRODUCTS_FILE = process.env.PRODUCTS_FILE;

type ProductInput = {
  id: string;
  category: string;
  name: string;
  spec: string;
  description?: string;
  price?: string;
  stock?: string;
  status?: string;
  sortOrder?: number;
  attributes?: Record<string, unknown>;
};

type ProductConfigFile = {
  source?: Record<string, unknown>;
  products: ProductInput[];
};

const defaultSeedData: ProductInput[] = [
  {
    id: "claude-kiro",
    category: "ai_api",
    name: "Claude / Kiro 通道",
    spec: "claude",
    description: "Claude 官方通道，支持高缓存和无缓存两种计费模式",
    price: "高缓存 0.4 | 无缓存 0.16",
    stock: "充足",
    status: "active",
    sortOrder: 1,
    attributes: {
      channel: "Claude / Kiro",
      priceCached: "0.4",
      priceUncached: "0.16",
      concurrency: "高",
      endpoint: "https://api.novaris.com.cn",
      tags: ["claude", "kiro", "4.7", "4.8"],
    },
  },
  {
    id: "claudecode",
    category: "ai_api",
    name: "claudecode",
    spec: "claudecode",
    description: "Claude 官方通道，支持高缓存和无缓存两种计费模式",
    price: "高缓存 0.4 | 无缓存 0.16",
    stock: "充足",
    status: "active",
    sortOrder: 1,
    attributes: {
      channel: "Claude",
      model: "claude-4.8",
      priceCached: "0.4",
      priceUncached: "0.16",
      concurrency: "高",
      tags: ["claude", "4.8"],
    },
  },
  {
    id: "claude-4.7",
    category: "ai_api",
    name: "Claude 4.7",
    spec: "4.7",
    description: "Claude 4.7 模型，高缓存和无缓存双模式",
    price: "高缓存 0.4 | 无缓存 0.16",
    stock: "充足",
    status: "active",
    sortOrder: 2,
    attributes: {
      channel: "Claude / Kiro",
      model: "claude-4.7",
      priceCached: "0.4",
      priceUncached: "0.16",
      concurrency: "高",
      tags: ["claude", "4.7"],
    },
  },
  {
    id: "claude-4.8",
    category: "ai_api",
    name: "Claude 4.8",
    spec: "4.8",
    description: "Claude 4.8 模型，高缓存和无缓存双模式",
    price: "高缓存 0.4 | 无缓存 0.16",
    stock: "充足",
    status: "active",
    sortOrder: 3,
    attributes: {
      channel: "Claude / Kiro",
      model: "claude-4.8",
      priceCached: "0.4",
      priceUncached: "0.16",
      concurrency: "高",
      tags: ["claude", "4.8"],
    },
  },
  {
    id: "claude-windsurf",
    category: "ai_api",
    name: "Claude / Windsurf 高缓存",
    spec: "windsurf",
    description: "Claude Windsurf 逆向渠道，介意勿拍，稳定跑量",
    price: "高缓存 0.4",
    stock: "稳定跑量",
    status: "active",
    sortOrder: 4,
    attributes: {
      channel: "Claude / Windsurf",
      priceCached: "0.4",
      concurrency: "高",
      isReverseProxy: true,
      notice: "逆向渠道，介意的别来",
      tags: ["claude", "windsurf"],
    },
  },
  {
    id: "ccmax",
    category: "ai_api",
    name: "CCMAX",
    spec: "ccmax",
    description: "CCMAX 直连/透传双模式，限时优惠",
    price: "1.0 限时优惠 0.7",
    stock: "充足",
    status: "active",
    sortOrder: 5,
    attributes: {
      channel: "CCMAX",
      priceStandard: "1.0",
      pricePromo: "0.7",
      promoNote: "限时优惠",
      modes: ["直连", "透传"],
      tags: ["ccamx"],
    },
  },
  {
    id: "gpt-pro",
    category: "ai_api",
    name: "GPT Pro",
    spec: "gpt-pro",
    description: "GPT 资源池 Pro 级别",
    price: "0.4",
    stock: "充足",
    status: "active",
    sortOrder: 6,
    attributes: {
      channel: "GPT 资源池",
      tier: "Pro",
      priceCached: "0.4",
      concurrency: "高",
      tags: ["gpt", "pro", "gpt-pro"],
    },
  },
  {
    id: "gpt-plus",
    category: "ai_api",
    name: "GPT Plus",
    spec: "gpt-plus",
    description: "GPT 资源池 Plus 级别",
    price: "0.16",
    stock: "充足",
    status: "active",
    sortOrder: 7,
    attributes: {
      channel: "GPT 资源池",
      tier: "Plus",
      priceCached: "0.16",
      concurrency: "高",
      tags: ["gpt", "plus", "gpt-plus"],
    },
  },
  {
    id: "gpt-image2",
    category: "ai_api",
    name: "GPT Image2",
    spec: "image2",
    description: "GPT Image2 图片生成，支持 1-16 张/次，1k/2k/4k 品质同价",
    price: "0.04/张",
    stock: "充足",
    status: "active",
    sortOrder: 8,
    attributes: {
      channel: "GPT Image2",
      pricePerImage: "0.04",
      batchSize: "1-16张/次",
      resolutions: ["1k", "2k", "4k"],
      priceNote: "品质都一个价",
      tags: ["gpt", "image", "image2", "图片生成"],
    },
  },
  {
    id: "gemini",
    category: "ai_api",
    name: "Gemini 系列",
    spec: "gemini",
    description: "Gemini 系列，量大并发稳",
    price: "0.6",
    stock: "量大并发稳",
    status: "active",
    sortOrder: 9,
    attributes: {
      channel: "Gemini 系列",
      priceCached: "0.6",
      concurrency: "高",
      strengthNote: "量大并发稳",
      tags: ["gemini"],
    },
  },
  {
    id: "seedance-2.0",
    category: "ai_api",
    name: "Seedance 2.0 满血版",
    spec: "seedance",
    description: "Seedance 2.0 满血版，首次外放，15秒工作流单次并发120-150条",
    price: "0.2-0.3/秒",
    stock: "首次外放",
    status: "active",
    sortOrder: 10,
    attributes: {
      channel: "Seedance 2.0",
      priceRange: "0.2-0.3/秒",
      version: "满血版",
      releaseNote: "首次外放",
      workflowConcurrency: "120-150条/15s工作流",
      targetClients: ["项目方", "工具站", "工作流", "矩阵号"],
      tags: ["seedance", "视频生成"],
    },
  },
];

async function loadProductData(): Promise<ProductInput[]> {
  if (PRODUCTS_FILE === undefined || PRODUCTS_FILE.length === 0) {
    return defaultSeedData;
  }

  const raw = await readFile(PRODUCTS_FILE, "utf8");
  const parsed: unknown = JSON.parse(raw);

  if (Array.isArray(parsed)) {
    return parsed as ProductInput[];
  }

  if (isProductConfigFile(parsed)) {
    return parsed.products;
  }

  throw new Error(`${PRODUCTS_FILE} 必须是商品数组，或包含 products 数组的配置对象`);
}

function isProductConfigFile(value: unknown): value is ProductConfigFile {
  return typeof value === "object" && value !== null && Array.isArray((value as ProductConfigFile).products);
}

async function seed() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL 环境变量未设置");
    process.exit(1);
  }

  const { db } = createDatabase(databaseUrl);
  const seedData = await loadProductData();

  console.log(`[seed] 插入 ${seedData.length} 条产品数据，tenantId=${TENANT_ID}${PRODUCTS_FILE !== undefined ? `，file=${PRODUCTS_FILE}` : ""}`);

  for (const item of seedData) {
    const row = {
      id: item.id,
      tenantId: TENANT_ID,
      category: item.category,
      name: item.name,
      spec: item.spec,
      description: item.description ?? "",
      price: item.price ?? "",
      stock: item.stock ?? "",
      status: item.status ?? "active",
      sortOrder: item.sortOrder ?? 0,
      attributes: item.attributes ?? {},
    };

    await db.insert(products).values(row).onConflictDoUpdate({
      target: [products.tenantId, products.id],
      set: {
        name: row.name,
        spec: row.spec,
        description: row.description,
        price: row.price,
        stock: row.stock,
        category: row.category,
        sortOrder: row.sortOrder,
        attributes: row.attributes,
        updatedAt: new Date(),
      },
    });
    console.log(`[seed] ✓ ${item.id} - ${item.name}`);
  }

  console.log("[seed] 完成");
  process.exit(0);
}

seed().catch((error) => {
  console.error("[seed] 失败:", error);
  process.exit(1);
});
