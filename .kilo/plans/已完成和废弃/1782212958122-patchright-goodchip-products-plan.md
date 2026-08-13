# Patchright 生成 GoodChip products.json 计划

> 状态：已完成并废弃。该 CLI/JSON 抓取方案历史上已经实现，后续由数据库、BullMQ、Product Import Adapter
> 和 ProductSnapshot 导入链路替代。本文仅保留为历史决策记录，不应恢复为当前正式商品导入入口。

## 目标

为 GoodChip 淘宝店建立一个可重复运行的抓取与清洗 workflow，使用 patchright TypeScript 从淘宝页面读取商品信息，生成当前系统可直接消费的 `products.json`。

第一版只针对 `etc/goodchip/products.json`，不改运行时主链路。生成结果默认写入候选文件，校验通过并显式 `--apply` 后才覆盖正式文件。

## 已确认决策

- 数据源：第一版优先淘宝 GoodChip 店铺。
- 浏览器访问：服务器预先登录淘宝账号，patchright 启动时读取本地用户数据目录或 cookies/storage 目录。
- 抓取入口：使用配置驱动，维护 `shopUrl/categoryUrls/itemUrls`；详情页优先，分类页用于发现补漏。
- 数据范围：客服检索优先，不追求电商后台级全量数据。
- AI 清洗：使用项目现有 OpenAI-compatible `fetch` 风格 + `zod`，不引入 LangChain；已安装但未实际使用的 `ai` SDK 暂不作为第一版依赖。
- 写入策略：默认生成 `etc/goodchip/products.generated.json`，通过 `--apply` 覆盖 `etc/goodchip/products.json`。
- 入库链路：继续使用现有 `PRODUCTS_FILE=etc/goodchip/products.json TENANT_ID=... npm run products:seed`。

## 影响范围

建议新增或调整：

- 新增 `etc/goodchip/product-sources.json`：抓取入口配置。
- 新增 `etc/scrape-goodchip-products.ts`：patchright 抓取与生成脚本。
- 新增或复用 `zod` schema：校验抓取配置、清洗中间结果和最终 `products.json`。
- 更新 `package.json` scripts：增加候选生成、应用生成结果的脚本。
- 更新 `.gitignore`：忽略浏览器用户数据目录、cookies/storage、原始抓取快照和临时输出。
- 必要时更新 `.env.example`：增加抓取相关环境变量示例，不写真实账号、Cookie、Token。

不建议第一版改动：

- 不改 `src/runtime`、`src/tools/product-tools.ts`、catalog 接口和数据库 schema。
- 不把抓取做成队列 worker 或常驻 job。
- 不提交浏览器登录态、cookies、原始 HTML、截图或敏感页面内容。

## 数据流

1. 读取 `etc/goodchip/product-sources.json`。
2. 校验 `GOODCHIP_TAOBAO_USER_DATA_DIR` 或等价浏览器用户数据目录是否存在。
3. patchright 使用该目录启动浏览器。
4. 打开店铺页和配置入口，检测是否仍处于登录态。
5. 从分类页发现商品详情页 URL，并与配置里的 `itemUrls` 合并去重。
6. 逐个访问详情页，抽取页面标题、价格文本、库存文本、SKU 文本、详情参数、图片 URL、商品 URL、itemId。
7. 先用确定性规则生成基础商品对象。
8. 可选调用 OpenAI-compatible 清洗接口，将页面文本归一化为客服检索字段。
9. 用 `zod` 校验最终对象；校验失败的商品不写入正式 `products`，记录到 `source.limitations`。
10. 生成 `{ source, products }` 结构到 `etc/goodchip/products.generated.json`。
11. 运行校验通过后，带 `--apply` 覆盖 `etc/goodchip/products.json`。
12. 使用现有 `products:seed` 导入数据库。

## 最终 JSON 结构

保持现有兼容结构：

```json
{
  "source": {
    "shopName": "知芯电子",
    "shopUrl": "https://goodchip.taobao.com",
    "sourcePlatform": "taobao",
    "fetchedAt": "ISO 时间",
    "extractionStatus": "complete | partial | failed",
    "evidence": [],
    "limitations": []
  },
  "products": []
}
```

每个商品保留现有必填字段：

- `id`
- `category`
- `name`
- `spec`
- `description`
- `price`
- `stock`
- `status`
- `sortOrder`
- `attributes`

`attributes` 建议包含：

- `sourcePlatform`
- `sourceUrl`
- `itemId`
- `images`
- `skuOptions`
- `detailAttributes`
- `aliases`
- `tags`
- `rawPriceText`
- `rawStockText`
- `extractionConfidence`
- `extractionWarnings`

价格和库存规则：

- 页面明确展示价格时写入 `price`，同时保存 `rawPriceText`。
- 页面明确展示库存时写入 `stock`，同时保存 `rawStockText`。
- 页面需要选择 SKU、登录态不足或文本含糊时，写 `待商家确认`，不要猜测。

## AI 清洗模块

实现 `ProductCleaner`，但不做复杂 agent loop。

输入：

- 商品 URL
- 页面标题
- SKU 文本
- 详情参数文本
- 页面可见描述片段
- 规则抽取出的基础字段

输出：

- 符合 `ProductInput` 的商品对象补全字段。
- 面向客服检索的 `aliases/tags/description/spec/category`。
- `extractionConfidence` 和 `extractionWarnings`。

调用方式：

- 复用 OpenAI-compatible `/chat/completions`。
- 使用环境变量配置模型、baseURL、apiKey、timeout。
- response 必须 parse JSON 并通过 `zod`。
- 调用失败、超时、非 JSON 或 schema 不通过时，使用规则结果降级。

建议环境变量：

- `GOODCHIP_SCRAPE_USER_DATA_DIR`
- `GOODCHIP_SCRAPE_HEADLESS`
- `GOODCHIP_SCRAPE_TIMEOUT_MS`
- `GOODCHIP_CLEANER_MODEL`
- `GOODCHIP_CLEANER_BASE_URL`
- `GOODCHIP_CLEANER_API_KEY`
- `GOODCHIP_CLEANER_TIMEOUT_MS`

## 失败模式与处理

- 登录态失效：停止抓详情页，输出明确错误；如允许降级，则只抓公开信息并标记 `partial`。
- 页面触发验证码或风控：不绕过验证码，不自动输入账号密码；记录 URL 到 limitations。
- 单个商品失败：跳过该商品并继续其他商品，不让整轮失败。
- AI 清洗失败：保留规则抽取结果，降低 `extractionConfidence`。
- 结果商品数为 0：禁止 `--apply` 覆盖正式文件。
- schema 校验失败：候选文件可保留调试信息，但不得覆盖正式文件。

## 实施步骤

1. 增加 patchright 依赖和脚本命令。
2. 增加 `.gitignore` 忽略项，覆盖浏览器用户数据目录、storage state、抓取快照和临时文件。
3. 新增 `etc/goodchip/product-sources.json`，包含 GoodChip 店铺 URL、分类 URL、商品详情 URL 数组和抓取限制。
4. 新增最终商品 schema 和中间抓取 schema，复用 `ProductInput` 字段语义。
5. 实现 patchright 浏览器启动，读取用户数据目录，不处理账号密码登录。
6. 实现分类页商品 URL 发现与详情页抽取。
7. 实现规则清洗：id 生成、分类映射、价格库存文本、图片、SKU、详情参数、别名基础抽取。
8. 实现 OpenAI-compatible 清洗器和 `zod` 结构化校验。
9. 实现候选文件写入和 `--apply` 覆盖逻辑。
10. 增加脚本级校验：候选文件必须符合 `{ source, products }`，商品数不能为 0，关键字段不能为空。
11. 更新 `.env.example` 和 `package.json` scripts。
12. 本地验证生成候选文件、JSON schema、TypeScript build 和现有测试。

## 建议脚本

- `products:scrape:goodchip`：生成候选文件。
- `products:scrape:goodchip:apply`：生成并覆盖正式 `etc/goodchip/products.json`。
- `products:seed`：继续使用现有导入脚本。

## 验证计划

- `npm run build`
- `npm run test:run`
- 运行抓取脚本生成 `etc/goodchip/products.generated.json`
- 校验候选 JSON 能被 `etc/seed-products.ts` 读取
- 若有本地数据库环境，执行 `PRODUCTS_FILE=etc/goodchip/products.json TENANT_ID=goodchip npm run products:seed`
- 抽样用 `searchProducts` 或现有产品查询流程验证别名、规格、品类能命中

## 回滚方案

- 默认不覆盖正式文件，候选文件失败可直接删除。
- 若已 `--apply` 覆盖，可通过 Git 恢复 `etc/goodchip/products.json`。
- 入库后如需回滚，重新使用上一版 `products.json` 执行 `products:seed` 覆盖 upsert 字段。

## 后续增强

- 多平台适配器：`taobao`、`1688`、`xianyu` 分别实现 extractor。
- 增加图片 OCR 或详情图参数提取。
- 增加定时 job，但需先明确运行环境、登录态刷新和告警策略。
- 如项目后续正式使用 `ai` SDK，可将清洗器从 `fetch` 切换到 `generateObject`。
