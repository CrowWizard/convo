# 商品 URL 导入与商品维护实施计划

> 状态：部分能力已完成，服务端 URL 抓取方案已废弃并归档。该计划原目标是由本项目接收淘宝店铺主页、
> 分类 URL 或单品 URL，并在服务端使用 Patchright 自动发现和抓取商品后导入平台。商品采集现已迁移到
> 独立服务，本项目不再继续建设淘宝登录态、店铺/分类发现、页面抓取或 LLM Cleaner。
>
> 当前平台边界：保留商品维护、导入 Job/Preview/Apply、ProductSnapshot 和标准化 API/Snapshot 接收能力；
> 独立采集服务负责访问外部电商页面、抽取和清洗，并将符合平台契约的标准化数据提交到本项目。
> 仓库中现有服务端 URL 导入代码属于历史兼容实现，不代表继续投入的产品方向，后续可单独安排下线清理。

## 目标

- 在 admin 后台新增商品导入和商品维护能力。
- 管理员只需填写平台和 URL，系统后台抓取商品、生成预览、确认后写入 `products` 表。
- 首期只实现淘宝；京东、拼多多、1688、自定义内容先在 UI 中展示为 disabled / coming soon。
- 正式链路不再依赖 `product-sources.json`、`products.generated.json`、`products.json` 或 CLI seed/scrape 文件。

## 当前代码事实

- 现有本地 CLI：`etc/scrape-products.ts` 读取 `etc/goodchip/product-sources.json`，生成 `etc/goodchip/products.generated.json`，可覆盖 `etc/goodchip/products.json`。
- 现有 seed：`etc/seed-products.ts` 可将 `products.json` 写入 `products` 表。
- 当前后台已有 Cookie 登录、租户上下文和 `/api/admin` 基线，但没有 Product 页面、Product API、导入任务表或后台 URL 抓取任务。
- `products` 表按 `(tenant_id, id)` 隔离，运行态 `PostgresProductCatalog` 已从该表按租户查询商品。

## 已确认决策

- 首期范围只包含商品目录：`products` 表、导入来源、导入任务、预览结果、商品维护。
- 不自动修改 Tenant、Flow、Intent、Provider、Tool 等运行配置。
- `product_import_sources.config` 使用 `JSONB`，不拆单独配置表。
- 淘宝抓取使用服务端预配置浏览器 profile；后台不上传账号、密码或 Cookie。
- 导入任务使用 BullMQ 异步执行，Admin API 只创建任务和查询状态。
- 写入采用两阶段：先生成 DB 预览，管理员确认后再应用到 `products`。
- 应用时只新增和更新，不自动删除或下架本次缺失的旧商品。
- 商品维护页支持手动 inactive 和 `manualLock`。
- `manualLock` 商品不被后续导入覆盖人工字段，只更新来源元信息和 warnings。
- 清洗策略为 LLM 可选增强：配置 `ITEM_CLEANER_*` 时使用 LLM；未配置时使用确定性规则。
- 环境变量统一使用 `ITEM_*` 前缀。
- 删除旧 CLI/JSON 链路，不做现有 GoodChip JSON 商品的静态迁移。

## 正式数据流

```text
后台表单 URL
→ product_import_sources.config
→ product_import_jobs
→ product_import_preview_items
→ 管理员确认 apply
→ products 表
```

替代关系：

- `product-sources.json` → `product_import_sources.config`
- `products.generated.json` → `product_import_preview_items`
- `products.json` → `products` 表
- `etc/scrape-products.ts` / `etc/seed-products.ts` → 删除，不再作为正式或兼容入口

## 保留的复杂配置

以下仍由现有后台页面维护，不由商品导入自动改写：

- Tenant 基础信息、环境变量、Provider 绑定、Flow 覆盖。
- Flow YAML 草稿、发布、回滚。
- Intent routing 和试运行。
- LLM / Knowledge Provider 端点、模型、密钥和 test。
- Tool 定义和 dry-run。
- 账号与权限。

## 数据模型

### `product_import_sources`

- `id` UUID primary key
- `tenant_id` TEXT not null references `tenants(id)`
- `kind` TEXT not null，取值 `taobao` / `jd` / `pdd` / `custom_text` / `1688`
- `name` TEXT not null
- `url` TEXT nullable，主入口 URL，便于列表展示和搜索
- `config` JSONB not null default `{}`，插件私有配置
- `status` TEXT not null default `active`
- `last_job_id` UUID nullable
- `created_at` / `updated_at`

淘宝首期 `config` 示例：

```json
{
  "shopUrl": "https://goodchip.taobao.com",
  "categoryUrls": [],
  "itemUrls": [],
  "maxItems": 80,
  "useCleaner": true
}
```

要求：每个 adapter 用自己的 zod schema 严格校验 `config`，不要让任意 JSON 漂移。

### `product_import_jobs`

- `id` UUID primary key
- `tenant_id` TEXT not null references `tenants(id)`
- `source_id` UUID nullable references `product_import_sources(id)`
- `kind` TEXT not null
- `status` TEXT not null，取值 `pending` / `running` / `succeeded` / `failed` / `canceled`
- `input` JSONB not null default `{}`，执行时的 source/config 快照
- `summary` JSONB not null default `{}`
- `error_code` TEXT nullable
- `error_message` TEXT nullable
- `started_at` / `finished_at` nullable
- `created_by` UUID nullable references `admin_accounts(id)`
- `created_at` / `updated_at`

`summary` 建议字段：`totalDiscovered`、`totalPreview`、`newCount`、`updateCount`、`warningCount`、`lowConfidenceCount`、`appliedCount`。

### `product_import_preview_items`

- `id` UUID primary key
- `job_id` UUID not null references `product_import_jobs(id) on delete cascade`
- `tenant_id` TEXT not null references `tenants(id)`
- `product_id` TEXT not null
- `action` TEXT not null，取值 `create` / `update` / `skip_locked` / `invalid`
- `confidence` TEXT not null，取值 `high` / `medium` / `low`
- `product` JSONB not null，候选 ProductInput
- `existing_product` JSONB nullable
- `diff` JSONB not null default `{}`
- `warnings` JSONB not null default `[]`
- `source_url` TEXT nullable
- `created_at`

### `products.attributes` 扩展

不新增列，首期写入：

- `sourcePlatform`
- `sourceUrl`
- `sourceId`
- `sourceJobId`
- `itemId`
- `images`
- `skuOptions`
- `detailAttributes`
- `aliases`
- `aliasesText`
- `tags`
- `tagsText`
- `extractionConfidence`
- `extractionWarnings`
- `manualLock`
- `lastImportedAt`

## 插件化设计

新增 `src/products/import/product-source-adapter.ts`：

```ts
export type ProductSourceKind = "taobao" | "jd" | "pdd" | "custom_text" | "1688";

export interface ProductSourceAdapter {
  kind: ProductSourceKind;
  isEnabled(): boolean;
  validateInput(input: ProductImportSourceInput): Promise<ProductImportValidationResult>;
  discover(input: ProductImportSourceInput, context: ProductImportContext): Promise<ProductImportDiscoveryResult>;
  extract(discovered: ProductImportDiscoveryResult, context: ProductImportContext): Promise<ProductImportPreviewItem[]>;
}
```

首期实现：

- `TaobaoProductSourceAdapter`
- 输入店铺主页 URL 后自动发现商品详情 URL。
- 高级参数支持分类 URL、单品 URL、最大商品数、是否启用 cleaner。
- 检测登录页、验证码、安全检测，返回受控失败。

后续扩展：

- `JdProductSourceAdapter`
- `PddProductSourceAdapter`
- `Alibaba1688ProductSourceAdapter`
- `CustomTextProductSourceAdapter`

前端来源选择器应读取后端 capabilities，不要硬编码可用状态。

## 环境变量

统一使用 `ITEM_*`：

- `ITEM_SCRAPE_USER_DATA_DIR`：服务端预登录浏览器 profile 目录，淘宝首期必需。
- `ITEM_SCRAPE_HEADLESS`：是否 headless 运行浏览器。
- `ITEM_SCRAPE_TIMEOUT_MS`：页面抓取超时。
- `ITEM_CLEANER_MODEL`：可选 LLM 清洗模型。
- `ITEM_CLEANER_BASE_URL`：可选 OpenAI-compatible base URL。
- `ITEM_CLEANER_API_KEY`：可选 LLM 清洗 API key。
- `ITEM_CLEANER_TIMEOUT_MS`：可选 LLM 清洗超时。

实施要求：

- 新代码只使用 `ITEM_*`。
- 不再新增 `GOODCHIP_*` 或 `PRODUCT_CLEANER_*`。
- 旧 `GOODCHIP_SCRAPE_*`、`PRODUCT_CLEANER_*` 不需要兼容，因为旧 CLI 会删除。

## 后端 API

所有接口挂在 `/api/admin`，沿用 Cookie session 和后端租户作用域。

### Capabilities

- `GET /api/admin/product-import/capabilities`
  - 返回来源类型、是否启用、禁用原因。
  - 首期 `taobao.enabled = true`，其他类型 `enabled = false`。

### Sources

- `GET /api/admin/product-import/sources?tenantId=`
- `POST /api/admin/product-import/sources?tenantId=`
  - 创建可复用来源。
  - 仅允许 `kind = taobao`。
- `PUT /api/admin/product-import/sources/:id`
- `POST /api/admin/product-import/sources/:id/run`
  - 创建 job 并入队。
- `POST /api/admin/product-import/run?tenantId=`
  - 一次性创建 source + job，适合首次导入。

### Jobs

- `GET /api/admin/product-import/jobs?tenantId=&sourceId=`
- `GET /api/admin/product-import/jobs/:id`
- `GET /api/admin/product-import/jobs/:id/preview`
- `POST /api/admin/product-import/jobs/:id/apply`
  - 将 preview 中 `create` / `update` 项 upsert 到 `products`。
  - `skip_locked`、`invalid` 不写入。
- `POST /api/admin/product-import/jobs/:id/cancel`
  - 首期只需要支持 pending 取消。

### Products 维护

- `GET /api/admin/products?tenantId=&q=&category=&status=`
- `GET /api/admin/products/:id?tenantId=`
- `PUT /api/admin/products/:id?tenantId=`
  - 编辑名称、分类、规格、描述、价格、库存、状态、sortOrder、attributes。
- `POST /api/admin/products/:id/inactive?tenantId=`
- `POST /api/admin/products/:id/lock?tenantId=`
- `POST /api/admin/products/:id/unlock?tenantId=`

## 前端页面

新增路由：

- `/products`
- `/products/import`
- `/products/import/:jobId`
- `/products/:id`

### 商品列表页

- 展示当前租户商品。
- 支持搜索、分类、状态筛选。
- 支持编辑、inactive、manual lock。
- 展示来源平台、最近导入时间、置信度。

### 导入页

- 来源选择：淘宝可选；京东、拼多多、1688、自定义内容 disabled，显示“即将支持”。
- 基础字段：来源名称、店铺主页 URL、最大商品数。
- 高级折叠区：分类 URL 列表、单品 URL 列表、是否使用 LLM 清洗。
- 提交后跳转 job 页面。

### Job 详情/预览页

- 展示状态、开始/结束时间、错误原因、统计摘要。
- succeeded 后展示 preview table：商品名、action、confidence、warnings、diff。
- 支持按 action、confidence、warning 过滤。
- 应用按钮只在 job succeeded 且有可应用项时启用。

## 任务执行流程

1. Admin API 校验登录态和租户作用域。
2. 创建或读取 `product_import_sources`。
3. 创建 `product_import_jobs`，状态为 `pending`。
4. 入队 BullMQ job，建议 queue name 为 `product-import`。
5. Worker 将 DB job 更新为 `running`。
6. Adapter 校验 `input/config`。
7. Taobao adapter 使用服务端 profile 打开浏览器。
8. 从店铺主页、分类页、单品 URL 发现商品详情 URL。
9. 抓取详情页可见文本、标题、价格、库存、SKU、图片、详情属性。
10. 规则清洗生成 ProductInput。
11. 如果 `ITEM_CLEANER_*` 可用且 source 配置允许，调用 LLM 清洗。
12. 与现有 `products` 对比生成 preview item。
13. 低置信度、价格/库存缺失、风控、登录异常写入 warnings。
14. 保存 preview items。
15. 更新 job 为 `succeeded` 或 `failed`。

## 应用预览流程

1. Admin API 校验 job 归属租户和状态。
2. 读取 preview items。
3. 对 `create` 执行 insert。
4. 对 `update` 执行 upsert。
5. 如果现有商品 `attributes.manualLock === true`，保留人工字段，只更新来源字段和 warnings。
6. 不处理本次缺失的旧商品。
7. 更新 job summary 的 applied count。

## 旧 CLI/JSON 清理

实施时删除：

- `etc/scrape-products.ts`
- `etc/seed-products.ts`
- `etc/goodchip/product-sources.json`
- `etc/goodchip/products.json`
- `products:scrape`
- `products:scrape:apply`
- `products:scrape:typecheck`
- `products:seed`

不做现有 GoodChip JSON 商品的静态迁移。新环境商品数据只能通过后台导入任务进入 `products` 表。

## 实施步骤

1. 清理旧 CLI 入口
   - 删除旧 scrape/seed 脚本和 GoodChip JSON 文件。
   - 从 `package.json` 移除相关 scripts。
   - 更新测试或引用，确保没有代码依赖旧文件。

2. 新增数据表和 Drizzle schema
   - `product_import_sources`
   - `product_import_jobs`
   - `product_import_preview_items`
   - 更新 `src/db/create-tables.ts`

3. 新增商品导入领域模块
   - 新建 `src/products/import/`
   - 新增 ProductInput schema、adapter registry、Taobao adapter、cleaner、diff/apply helper。
   - 迁移旧脚本中的可复用逻辑到正式后端模块，但不保留 CLI。

4. 新增 BullMQ 任务队列
   - `ProductImportQueue`
   - `ProductImportWorker`
   - `ProductImportProcessor`
   - 在 `src/server.ts` 启动 worker 并在 shutdown 时关闭。

5. 新增 Admin API
   - product import capabilities / sources / jobs / preview / apply。
   - products list/detail/update/inactive/lock/unlock。
   - 所有写操作使用 JSON content-type 和 zod strict 校验。

6. 新增前端 contract 和 endpoints
   - `admin/src/lib/contracts.ts` 增加 product import 和 product schemas。
   - `admin/src/lib/endpoints.ts` 增加 product endpoints。

7. 新增后台页面
   - Products list。
   - Product detail/edit。
   - Product import create。
   - Product import job preview。
   - Sidebar navigation。

8. 加强商品查询运行态适配
   - 确认 `PostgresProductCatalog` 可搜索 aliases/tags/attributes。
   - 如必要增加 product attributes 搜索性能优化或索引计划。

9. 测试覆盖
   - Adapter input validation。
   - Taobao URL normalize / item discover 纯函数测试。
   - Product diff / manualLock apply 测试。
   - Admin API 未登录、租户越权、创建 job、apply preview 测试。
   - Products list/update/inactive/lock API 测试。

10. 验证
   - `pnpm run build`
   - `pnpm run test:run`
   - `pnpm --filter convo-admin typecheck`
   - `pnpm --filter convo-admin build`

## 风险与处理

- 淘宝登录态失效：任务失败并提示服务端 profile 需要重新登录，不在后台接收敏感凭证。
- 淘宝风控/验证码：任务失败或部分成功，warnings 写入 preview，不直接污染 products。
- 价格、库存、SKU 抓取不完整：预览中标记低置信度，管理员确认后才应用。
- LLM 清洗编造字段：prompt 明确禁止编造；结果通过 zod schema；来源原文保留在 attributes；低置信度展示给管理员。
- 长任务阻塞：使用 BullMQ worker，Admin API 只创建任务和查询状态。
- 多租户越权：所有 source/job/product API 必须通过后端 actor 解析 tenant scope，不能信任前端 tenantId。
- 人工维护被覆盖：使用 `manualLock`，并在预览中将锁定商品标记为 `skip_locked` 或只允许来源字段更新。
- 缺失商品误下架：首期导入不自动下架或删除，维护页手动 inactive。
- 删除旧 JSON 后没有默认商品：接受该结果，新商品必须由后台导入任务生成。

## 验收场景

- 未登录访问 Products 页面跳 `/login`。
- 平台管理员选择租户后创建淘宝导入来源，任务归属该租户。
- 租户管理员创建任务时后端强制归属自身租户。
- 京东、拼多多、1688、自定义内容在 UI 中可见但禁用。
- 淘宝 profile 不存在时任务失败并展示可理解错误。
- 抓取部分成功时 preview 展示 warnings，不自动写入 products。
- 点击应用后新增/更新商品可在商品列表中看到。
- 手动 inactive 的商品不会被自动删除。
- manualLock 商品不会被下次导入覆盖人工字段。
- 仓库中不再存在旧 `products:scrape*`、`products:seed` 正式入口。

## 暂不做

- 定时重跑 source。
- 导入预览逐项编辑。
- 京东、拼多多、1688、自定义内容 adapter 实现。
- 旧 GoodChip JSON 商品静态迁移。
