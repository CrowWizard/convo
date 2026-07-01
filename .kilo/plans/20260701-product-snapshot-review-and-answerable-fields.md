# 商品快照抓取、审核与可回复字段治理计划

## 背景

当前 `item-snapshot` 插件已经能从淘宝/天猫 2025 详情页抓到标题、价格、库存、SKU、主图、详情图和部分参数，但导入后的商品信息仍然存在三个问题：

1. SKU 维度信息没有结构化沉淀。页面里实际能拿到每个 `skuId` 的价格、库存数、库存文案和无货状态，但当前只保留顶层 `skuOptions` 与顶层价格/库存。
2. 后台审核能力不足。`ProductImportJobPage` 可以预览，但不能在应用前修改导入字段；`ProductDetailPage` 只编辑基础字段，无法逐项维护“品牌、配料表、保质期、发货、运费、SKU 库存”等结构化属性。
3. 客服可回复信息缺少安全边界。类似 `配料表：详见包装说明`、`食品添加剂：详见包装说明`、`生产日期：见包装` 这类字段不能直接给客户答复，必须被标记为不可回复或待商户确认。

## 目标

- 新增一套更完整的淘宝/天猫商品快照抓取插件逻辑，优先解析 `window.__ICE_APP_CONTEXT__.loaderData.home.data.res`。
- 后端导入时保留原始抓取事实、结构化 SKU、可审核字段和 AI 可回复字段。
- 后台导入任务预览和商品详情页支持商户负责人修改结构化信息，并决定哪些字段允许用于客服回复。
- 增加本地规则优先、AI 辅助的字段筛选：模棱两可、不可直接回复客户、需要看包装/联系客服/以页面为准的信息默认不进入可回复知识。
- 保持现有 `products` 表兼容，优先在 `attributes` 中扩展结构，避免大规模迁移。

## 非目标

- 不做绕过淘宝/天猫风控、验证码或登录限制。
- 不抓 Cookie、localStorage、sessionStorage、账号密码或整页 HTML。
- 不把图文详情图片 OCR 化为文本，本阶段只保存图片 URL 和有限 `data-desc`。
- 不默认把所有抓取字段直接暴露给客服 AI。
- 不引入复杂 PIM 系统或多表商品建模，除非现有 `attributes` 方案无法支撑。

## 现场调试结论

### 淘宝样本

URL: `https://item.taobao.com/item.htm?id=976959689814`

已确认数据源：

- `res.item.title`: 商品标题。
- `res.item.images`: 主图。
- `res.skuBase.props`: SKU 维度和值。
- `res.skuBase.skus`: `propPath -> skuId`。
- `res.skuCore.sku2info[skuId]`: SKU 价格、库存数、库存文案。
- `res.componentsVO.priceVO`: 顶层价格。
- `res.componentsVO.titleVO.salesDesc`: 销量。

样本 SKU 能力：

- `PM101 100v10A普通版`: `quantity=0`, `quantityText=无货`, DOM `data-disabled=true`。
- `PM101S 100v10A 带离线记录功能`: `quantity=2`, `quantityText=即将售罄`。

结论：可以准确分析每个 SKU 的价格、库存和无货状态。

### 天猫样本

URL: `https://detail.tmall.com/item.htm?id=1016617864188`

已确认数据源：

- `res.item.title`: 商品标题。
- `res.item.images`: 主图。
- `res.seller`: 店铺信息。
- `res.componentsVO.priceVO`: 优惠前价、店铺优惠后价。
- `res.componentsVO.deliveryVO`: 发货时效、运费、发货地、收货地。
- `res.componentsVO.titleVO`: 已售、可开发票等副标题。
- `res.skuBase.props`: `净含量`、`颜色分类`。
- `res.skuBase.skus`: SKU 组合。
- `res.skuCore.sku2info[skuId]`: SKU 价格、库存数、库存文案。
- 页面参数区域 DOM: 品牌、产地、净含量、包装方式、配料表、保质期、食品添加剂等。
- `#imageTextInfo-container img`: 图文详情图和资质图。

结论：天猫页也能拿到商品详细信息，但参数区域需要专门键值解析，并且部分字段必须被判为不可直接客服回复。

## 建议数据结构

继续使用 `products.attributes` 扩展，避免第一阶段新增表。

```ts
type ProductAttributesV2 = {
  sourcePlatform: "taobao" | "tmall";
  sourceUrl: string;
  itemId: string;
  spuId?: string;
  seller?: {
    sellerId?: string;
    shopId?: string;
    shopName?: string;
    sellerNick?: string;
    sellerType?: string;
  };
  media?: {
    mainImages: string[];
    descImages: Array<{ url: string; label?: string }>;
  };
  skuDimensions: Array<{
    pid: string;
    name: string;
    values: Array<{
      vid: string;
      name: string;
      image?: string;
      selected?: boolean;
      empty?: boolean;
    }>;
  }>;
  skuDetails: Array<{
    skuId: string;
    propPath: string;
    options: Array<{ pid: string; name: string; vid: string; value: string }>;
    price?: string;
    priceTitle?: string;
    promotionPrice?: string;
    promotionPriceTitle?: string;
    quantity?: number;
    quantityText?: string;
    available: boolean;
    logisticsTime?: string;
  }>;
  facts: Array<{
    key: string;
    value: string;
    source: "structured" | "dom" | "derived" | "manual";
    confidence: "high" | "medium" | "low";
    answerable: boolean;
    status: "approved" | "needs_review" | "rejected";
    reason?: string;
    originalValue?: string;
    updatedAt?: string;
    updatedBy?: string;
  }>;
  importAudit?: {
    snapshotVersion: number;
    sanitizerVersion: number;
    importedAt: string;
    warnings: string[];
  };
};
```

说明：

- `skuDetails` 用于客服回答“某型号多少钱、有货吗”。
- `facts` 用于客服回答“品牌、产地、保质期、包装规格”等。
- `answerable=false` 的字段不进入客服 AI 上下文。
- `status=needs_review` 的字段在后台突出展示，商户负责人确认后才能变为 `approved`。

## 字段筛选策略

### 第一层：确定性规则

默认不可回复，必须 `needs_review`：

- value 包含 `详见包装`、`见包装`、`以包装为准`、`咨询客服`、`以实物为准`、`随机`、`约`、`可能`、`预计` 且涉及配料、食品添加剂、生产日期、保质期、认证、适用人群。
- key 属于高风险食品/医疗/安全字段：`配料表`、`食品添加剂`、`生产日期`、`过敏原`、`执行标准`、`许可证编号`。
- value 为空、过短、明显是导航词或重复噪声。
- 从图文详情图片 `data-desc` 发现但没有文本值的字段。

默认可回复：

- SKU 名称、SKU 价格、SKU 库存数、SKU 库存文案。
- 商品标题、店铺名、已售、运费、发货地、发货时效。
- 明确值的低风险参数：品牌、产地、净含量、包装规格、包装方式。

默认待审核但不直接回复：

- 保质期、配料表、食品添加剂，即使值看起来明确，也建议商户负责人确认。

### 第二层：AI 辅助筛选

在本地规则之后，使用现有租户 LLM Provider 做可选清洗。

输入：

- 商品标题。
- `facts` 候选列表。
- SKU 列表摘要。
- 当前租户业务上下文。

输出：

```ts
type FactScreeningResult = {
  facts: Array<{
    key: string;
    value: string;
    answerable: boolean;
    status: "approved" | "needs_review" | "rejected";
    reason: string;
    safeReplyValue?: string;
  }>;
};
```

约束：

- AI 只能降级字段，不允许把规则已判定高风险的字段自动升为 `approved`。
- AI 输出必须 Zod 校验，失败则使用规则结果。
- 未配置 LLM 时不阻塞导入，全部走规则筛选。

## 后端实施计划

### 阶段 1：快照 schema 扩展

修改位置：

- `src/admin/http/product-admin-routes.ts`
- `src/products/import/taobao-adapter.ts`
- `admin/src/lib/contracts.ts`
- `extensions/item-snapshot/*`

工作内容：

- 快照 schema 增加 `seller`、`skuDimensions`、`skuDetails`、`facts`、`media`、`rawStructuredHints`。
- 插件正式上传时不上传 debugSignals，但上传结构化 `skuDetails/facts`。
- 后端 normalize 时保留新字段。
- 服务端 Patchright 抽取脚本与插件采集函数尽量复用同一逻辑，避免两套规则漂移。

验收：

- 淘宝样本能生成 7 个 `skuDetails`，其中 3 个 `available=false`。
- 天猫样本能生成 1 个 `skuDetails`，价格含优惠前/优惠后，库存 `200`。
- `descImages` 能包含图文详情图。

### 阶段 2：商品构建与安全字段筛选

新增/修改：

- `src/products/import/product-fact-sanitizer.ts`
- `src/products/import/taobao-adapter.ts`
- `test/product-import.test.ts`

工作内容：

- 新增规则清洗器：`sanitizeProductFacts`。
- 将安全字段写入 `attributes.facts`。
- 将客服可用字段另存为 `attributes.answerableFacts` 或通过 `facts.filter(answerable && approved)` 派生。
- `buildTaobaoProductFromSnapshot` 的 `description` 不再直接使用大段 visibleText；改用安全摘要。
- `price/stock/spec` 优先从 SKU 维度聚合：
  - 单 SKU：直接展示该 SKU 价格/库存。
  - 多 SKU：展示价格区间和库存概览，例如 `￥15-￥79`、`4 款有货，3 款无货`。

验收：

- `配料表: 详见包装说明` 默认 `answerable=false,status=needs_review`。
- `品牌: 乳玉皇妃` 可进入可回复字段。
- 无货 SKU 不被展示为“有货”。

### 阶段 3：管理后台导入预览可编辑

修改位置：

- `admin/src/features/products/ProductImportJobPage.tsx`
- `admin/src/lib/contracts.ts`
- `src/admin/http/product-admin-routes.ts`

工作内容：

- 导入预览项支持编辑产品基础字段：名称、规格、价格、库存、描述、分类。
- 预览项支持编辑 `facts`：key、value、answerable、status、reason。
- 预览项支持查看 SKU 明细：skuId、选项、价格、库存、是否可售。
- 增加 `PUT /api/admin/product-import/jobs/:jobId/preview/:previewItemId` 保存预览修改。
- `apply` 使用修改后的预览 product，而不是原始导入 product。

验收：

- 商户负责人能在应用前把 `详见包装说明` 改成明确内容，或标记为不可回复。
- 预览页显示 `待审核字段数量` 和 `不可回复字段数量`。
- 应用后 `products.attributes.facts` 保留人工修改结果。

### 阶段 4：商品详情页结构化维护

修改位置：

- `admin/src/features/products/ProductDetailPage.tsx`
- `src/admin/http/product-admin-routes.ts`
- `admin/src/lib/contracts.ts`

工作内容：

- 商品详情页拆成三个区域：基础信息、SKU 明细、客服可回复信息。
- SKU 明细可编辑价格、库存、是否上架、备注。
- `facts` 表格可编辑 key/value，并切换：可回复、待确认、不回复。
- 保存时写回 `attributes`。
- 对 `needs_review` 字段显示醒目提示，但不使用粗侧边条。

验收：

- 负责人能直接维护客服口径字段。
- 被标记不可回复的字段不会出现在客服查询工具输出中。

### 阶段 5：运行时产品查询只使用可回复字段

需要定位并修改产品查询工具：

- 产品查询工具应只读取：基础字段 + `facts` 中 `answerable=true,status=approved` 的字段 + 可售 SKU。
- 对不可回复字段返回内部提示或不返回，避免客服 AI 引用。
- 对无货 SKU 明确回答无货，不要泛化为商品有货。

验收：

- 客户问“配料表是什么”，如果字段是 `详见包装说明/needs_review`，客服不回答该值，应回复“这个信息需要商家确认，以商品包装或商家确认为准”。
- 客户问“PM101 有货吗”，回复无货。
- 客户问“PM101S 多少钱”，回复对应 SKU 价格和库存。

## 前端交互设计

### 导入预览页

布局：

- 顶部任务状态保持不变。
- 每个商品预览卡片新增三块：
  - SKU 明细表。
  - 待审核字段。
  - 客服可回复字段。
- 字段状态使用 Badge：`可回复`、`待确认`、`不回复`。
- 字段编辑采用 inline form，不默认弹 modal。

操作：

- `保存预览修改`。
- `一键隐藏风险字段`。
- `恢复抓取值`。
- `应用预览` 前，如果还有 `needs_review` 字段，给非阻塞提示：这些字段不会用于客服回复。

### 商品详情页

布局：

- 基础字段仍在顶部。
- SKU 明细使用表格。
- 客服可回复信息使用可编辑表格。
- 原始抓取信息折叠展示，只读。

字段表列：

- 字段名。
- 当前值。
- 状态。
- 是否用于客服回复。
- 风险原因。
- 操作。

## 插件实施计划

建议保留当前 `item-snapshot` 目录，但内部升级为 `snapshotVersion=2`。是否新建目录取决于是否需要并行保留旧插件。

优先策略：不新建一个完全重复插件，而是在现有插件中新增 V2 快照结构。理由：

- 上传会话、构建脚本、manifest、debug 页都已存在。
- 后台入口已经绑定 `item-snapshot`。
- 新建插件会导致两个插件并存，增加使用混乱。

如果坚持“新的抓取插件”，建议目录：

- `extensions/item-snapshot-v2/`

但第一阶段仍可复用现有 `background.js`、`config.js` 和 debug 页设计。

插件 V2 抓取顺序：

1. 读取 `__ICE_APP_CONTEXT__.loaderData.home.data.res`。
2. 解析 `item/seller/componentsVO/skuBase/skuCore`。
3. DOM 解析参数信息和详情图。
4. DOM selector 兜底。
5. 输出正式 snapshot，不包含 Cookie、storage、整页 HTML。

## 验证计划

本地验证：

- `node --check extensions/item-snapshot/popup.js && node --check extensions/item-snapshot/debug.js && node --check extensions/item-snapshot/background.js`
- `pnpm extension:item-snapshot:build`
- `pnpm run build`
- `pnpm vitest run test/product-import.test.ts`
- `pnpm --filter convo-admin typecheck`
- `pnpm --filter convo-admin build`

样本页面验证：

- 淘宝：`https://item.taobao.com/item.htm?id=976959689814`
- 天猫：`https://detail.tmall.com/item.htm?id=1016617864188`

必须断言：

- SKU 组合数量正确。
- 无货 SKU 不进入“可售”列表。
- SKU 价格与库存数正确。
- `详见包装说明` 类字段不可回复。
- 商户修改后的字段能被 apply 并进入商品详情。
- 客服产品查询只使用可回复字段。

## 风险与回滚

风险：

- 淘宝/天猫内部状态对象字段可能变动。
- AI 清洗误判，错把可回复字段降级或错把风险字段放行。
- `attributes` 结构复杂后前端编辑容易出错。

缓解：

- 所有抓取字段保留 `source/confidence/originalValue`。
- AI 只能降级，不允许覆盖高风险规则。
- 保存前用 Zod 校验 `attributes` 子结构。
- 导入预览可恢复抓取原值。

回滚：

- 保留旧基础字段 `name/spec/price/stock/description`。
- 新增字段全部放在 `attributes`，回滚时忽略 `facts/skuDetails` 即可。
- 插件上传失败时可继续使用当前低维快照字段。

## 需要确认的问题

1. “新的抓取插件”是否必须是新目录和新扩展名，还是允许在现有 `item-snapshot` 上升级为 V2？推荐升级现有插件。
2. 负责人审核字段时，是否允许“有待确认字段但仍应用商品”？推荐允许应用，但待确认字段不进入客服可回复信息。
3. AI 清洗是否可以调用当前租户配置的 LLM Provider？如果未配置，是否只走规则筛选？推荐是。
4. 对食品类字段是否采用更严格策略：配料表、食品添加剂、保质期、生产日期默认都必须人工确认？推荐是。
5. 商品查询回复里是否需要展示无货 SKU？推荐客户问到具体 SKU 时展示；泛问商品时只概括“部分型号无货”。
