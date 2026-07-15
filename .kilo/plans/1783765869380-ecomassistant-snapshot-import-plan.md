# EcomAssistant 统一商品快照与导入适配计划

## 目标

将 EcomAssistant 各平台采集结果统一为版本化 `ProductSnapshot`，完整持久化原始快照，由后端 Adapter 映射为现有 `ProductInput`，继续复用 Preview、Diff、Apply 及现有 `products` 表。

## 已确认决策

- `products` 保持“核心关系字段 + `attributes JSONB`”，不改为全 JSONB。
- `product_import_snapshot_uploads` 扩展为原始快照存储层，不新增平行快照表。
- 原始快照存入 `snapshot JSONB`；平台、商品 ID、采集时间等查询字段同时拆列。
- 后端负责 `ProductSnapshot → ProductInput` 映射；插件不直接生成最终商品模型。
- 新上传协议使用 `schemaVersion = "ecom-product-snapshot/v1"`。
- 使用租户范围内的 `snapshotId` 唯一约束实现幂等。
- 兼容现有上传结构一个过渡周期，不破坏历史快照记录。

## 数据流

```text
EcomAssistant 平台采集器
  → ProductSnapshot v1
  → 上传 API 鉴权与 Schema 校验
  → product_import_snapshot_uploads.snapshot JSONB
  → Snapshot Adapter
  → ProductInput / warnings / diagnostics
  → product_import_preview_items
  → Preview / Diff / 人工修订
  → Apply
  → products（关系字段 + attributes JSONB）
```

## 实施步骤

### 1. 定义统一 ProductSnapshot

新增 `src/products/import/product-snapshot.ts`：

- 使用 Zod 定义并导出 Schema、类型和版本常量。
- 必填顶层字段：
  - `schemaVersion`
  - `snapshotId`
  - `source.platform`
  - `source.url`
  - `source.itemId`
  - `capturedAt`
  - `title`
  - `pricing`
  - `media`
  - `attributes`
  - `variants`
  - `seller`
  - `description`
  - `evidence`
  - `diagnostics`
- 首版平台覆盖当前插件实际支持的 `1688`、`taobao`、`tmall`、`icbu`；未知平台拒绝或经明确兼容分支处理。
- 校验 URL、ISO 时间、非空商品 ID，并限制字符串、数组和对象载荷规模。
- `snapshotId` 接受 UUID；重试必须复用同一值。

### 2. 扩展快照上传表并迁移

修改：

- `src/db/schema/product-import-snapshot-uploads.ts`
- `src/db/create-tables.ts`
- Drizzle migration

新增字段：

```text
tenant_id          TEXT REFERENCES tenants(id)
schema_version     TEXT
snapshot_id        TEXT
source_platform    TEXT
source_item_id     TEXT
captured_at        TIMESTAMPTZ
snapshot           JSONB
normalized         JSONB
diagnostics        JSONB NOT NULL DEFAULT '{}'
```

迁移策略：

1. 为兼容历史记录，新增核心字段第一阶段允许 `NULL`。
2. 保留现有 `source_url`、`title`、`session_id`、`job_id`。
3. 新协议上传路径强制写入所有核心字段，不依赖数据库 `NOT NULL` 代替业务校验。
4. 不伪造历史快照；旧记录保持 `snapshot = NULL`。
5. 新增唯一部分索引：`(tenant_id, snapshot_id)`，仅对 `snapshot_id IS NOT NULL` 生效。
6. 新增索引：`(tenant_id, created_at)`、`(source_platform, source_item_id)`；保留现有 Session、Job 索引。

### 3. 实现 Snapshot Adapter

新增 `src/products/import/snapshot-adapter.ts`：

- 输入：已校验的 `ProductSnapshot`、`tenantId`、`jobId`。
- 输出：`ProductInput`、confidence、warnings、diagnostics。
- 映射规则：
  - `source.itemId → id`
  - `title → name`
  - 平台分类或稳定默认分类 → `category`
  - variants 摘要或“默认规格” → `spec`
  - `description.text` 优先，必要时降级到安全处理后的描述内容 → `description`
  - `pricing.current → price`
  - variants 可用库存汇总 → `stock`
  - `status = active`、`sortOrder = 0`
- `attributes` 保存嵌套 `source`、`pricing`、`media`、`variants`、`seller`、`evidence`、`diagnostics`。
- 同时保留当前兼容字段：`sourcePlatform`、`sourceUrl`、`itemId`、`sourceJobId`、`lastImportedAt`。
- 缺少非关键字段时生成 warning 并使用稳定默认值；缺少商品 ID、标题等关键字段时返回不可导入结果。
- Adapter 输出必须再次通过 `productInputSchema`。

### 4. 升级上传 API

修改 `src/admin/http/product-admin-routes.ts`：

- 上传请求优先接受统一 Snapshot；保留旧 `snapshot` Payload 的兼容解析。
- 继续执行上传 Token、Session 有效期和租户校验。
- 新协议按 `source.platform` 校验 URL，不再将入口硬编码为仅淘宝/天猫。
- 处理顺序固定为：
  1. 校验并规范化 Snapshot。
  2. 按 `(tenantId, snapshotId)` 查询幂等记录。
  3. 已存在时返回关联的既有 Job，不重复创建 Job、Upload、Preview。
  4. 创建 Job。
  5. 保存原始 Snapshot Upload。
  6. 调用 Adapter，并保存 `normalized` 和 diagnostics。
  7. 调用现有 `buildPreviewItems`。
  8. 保存 Preview，完成 Job 和 Session 状态更新。
- 使用数据库唯一约束处理并发重复上传，捕获唯一冲突后读取既有记录。
- Adapter 失败时保留原始快照及错误 diagnostics，并将 Job 标记失败。
- 明确错误码：`snapshot_schema_invalid`、`snapshot_version_unsupported`、`snapshot_source_invalid`、`snapshot_adapter_failed`。
- 旧 Payload 先转换为 `ProductSnapshot v1` 再进入统一链路；兼容逻辑隔离，避免继续扩散旧字段。

### 5. 建立 Preview 到 Snapshot 的追溯

修改：

- `src/db/schema/product-import-preview-items.ts`
- `src/db/create-tables.ts`
- Drizzle migration
- Preview 写入与映射代码

新增可空外键：

```text
snapshot_upload_id UUID REFERENCES product_import_snapshot_uploads(id) ON DELETE SET NULL
```

- 新快照导入必须写入该关联。
- 非快照导入和历史 Preview 可保持 `NULL`。
- Preview API 返回 `snapshotUploadId`，但不默认返回完整原始快照，避免大载荷和证据泄漏。
- 保持现有 Preview 编辑、Diff、Apply 行为不变。

### 6. 统一 EcomAssistant 输出

修改：

- `EcomAssistant/src/content.js`
- 必要时仅为协议转发修改 `EcomAssistant/src/background.js`

工作项：

- 保留各平台现有采集函数，新增单一 `normalizeToProductSnapshot` 边界。
- 将 1688、Alibaba、淘宝、天猫结果映射为相同顶层结构。
- 每次新采集生成 UUID `snapshotId`；网络重试和按钮重试复用待上传快照及其 ID，页面重新采集才生成新 ID。
- 将字段来源、选择器/结构化数据来源及置信度写入 `evidence`。
- 将缺失字段、降级路径、采集器版本写入 `diagnostics`。
- Background 只负责鉴权、超时、请求和错误转发，不承担平台业务映射。
- 删除新链路中的硬编码服务地址依赖，继续使用现有可配置 API Base URL；不在日志中输出 Token 或完整敏感载荷。

### 7. 兼容 manualLock 与最终商品属性

修改 `src/products/import/diff-apply.ts`：

- 扩展 `sourceAttributePatch`，支持新嵌套 `source`、`diagnostics` 及 Snapshot 标识。
- 保留旧平铺来源字段兼容。
- 锁定商品只更新允许的来源元数据，不覆盖人工维护的名称、描述、价格、库存、规格及业务属性。
- 明确验证嵌套对象合并，避免以新来源属性整体覆盖现有 `attributes`。

### 8. 测试与本地验证

新增或扩展测试：

- `test/product-snapshot.test.ts`
- `test/product-import.test.ts`
- Product Admin 上传路由测试

覆盖场景：

1. ProductSnapshot v1 合法与非法输入。
2. 四个平台采集结果统一映射。
3. Snapshot → ProductInput 字段映射及 Schema 二次校验。
4. 缺价格、库存、图片、SKU、描述时的降级和 warnings。
5. 缺商品 ID、标题时失败且原始 diagnostics 可追溯。
6. 同租户同 snapshotId 串行及并发重复上传幂等。
7. 不同租户可使用相同 snapshotId，且数据隔离。
8. Token 无效、Session 过期、不支持 Schema 版本和来源 URL 错误。
9. Preview 关联原始 Upload，旧 Preview 兼容空关联。
10. Apply 创建、更新及 Diff 行为不回归。
11. manualLock 只更新允许的来源字段。
12. 旧 Payload 经兼容 Adapter 正常导入。
13. 数据库迁移可在含历史 Upload 的数据库执行。

根据 `package.json` 实际脚本执行全部本地验证，至少包括测试、lint、typecheck、build；若脚本名称不同，以仓库定义为准。验证迁移后检查唯一索引、外键和 JSONB 字段读写。

### 9. 兼容期收口

- 新旧协议响应保持现有插件可识别的成功/错误格式。
- 通过 diagnostics 或服务端统计确认旧协议使用情况，不记录完整敏感载荷。
- 新版 EcomAssistant 稳定后再删除旧 Payload 兼容转换。
- 不删除历史 Snapshot；未来 Schema 版本通过独立 Adapter 演进。

## 关键风险与防护

- **重复上传**：应用层预查不足以处理并发，必须依赖唯一索引并处理冲突。
- **历史迁移失败**：新增字段先可空，不为历史数据构造虚假 Snapshot。
- **JSONB 失控**：Schema 限制载荷规模，查询字段拆列，API 不默认返回完整快照。
- **平台结构漂移**：漂移信息进入 diagnostics，平台采集与后端标准模型通过 Adapter 隔离。
- **人工数据被覆盖**：manualLock 路径只合并白名单来源字段。
- **旧插件中断**：旧 Payload 转换集中在兼容入口，并保留一个发布过渡周期。

## 完成标准

- EcomAssistant 支持的平台均上传 `ProductSnapshot v1`。
- 原始 Snapshot、标准化结果和 diagnostics 可追溯。
- 重复上传不产生重复 Job 或 Preview。
- Adapter 输出通过现有 `productInputSchema`。
- Preview、Diff、人工修订、Apply 及 `products` 表结构继续正常工作。
- 历史数据迁移成功，旧 Payload 在兼容期可用。
- 本地测试、lint、typecheck、build 全部通过。
