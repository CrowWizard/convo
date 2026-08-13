# 多租户运行时改造计划

> 状态：已完成并归档。租户配置、Flow/Intent/Agent/渠道解析、用户/商品/Session 隔离、版本绑定、缓存与
> 安全测试均已落地。2026-08-13 对现有 PostgreSQL 执行 `users(tenant_id,id)` 复合主键迁移，并将
> conversations、conversation_events、flow_results 外键同步改为 `(tenant_id,user_id)`；迁移回填 2 个
> 历史孤儿用户。真实 PostgreSQL/Redis 测试验证相同 userId、productId、sessionId 跨租户互不冲突，测试数据
> 自动清理；`pnpm build`、全量测试和差异检查通过。

## 背景

当前代码已在消息、Redis Session、事件、流程结果和产品查询中携带 `tenantId`，但 Flow、intents、AI 客服人设和 Libredesk 渠道配置仍是全局启动配置。多租户第一阶段采用 DB 配置为真源，通过 seed/脚本维护，不做完整管理后台。

## 已确认决策

- 租户配置以 DB 为真源，第一阶段用脚本/seed 写入和发布。
- 客服 ID 表示 AI 客服人设，不表示真实外部坐席账号。
- 租户可完整自定义 Flow YAML 和 intents JSON。
- Flow/intents 采用 `draft/published/version`，新会话使用最新 published，旧会话绑定启动时版本继续跑完。
- 产品 ID 改为租户内唯一，即 `(tenant_id, product_id)` 唯一。
- 未知或禁用租户直接拒绝，不自动创建会话、用户或配置。
- Libredesk 渠道凭证纳入 DB 配置；模型 API Key 仍全局共享，不按租户拆分。
- 配置读取使用短 TTL 缓存，发布后无需重启，允许短时间延迟。

## 实施任务

1. 安全前置修复
   - 移除或脱敏 `LibredeskAdapter` 中 `webhookSecret`、`apiKey`、`apiSecret` 的日志输出。
   - 确保后续事件 payload、错误日志和调试日志不写入渠道密钥。

2. 数据模型与初始化脚本
   - 新增 `tenants` 表：`id`、`name`、`status`、`settings`、`created_at`、`updated_at`。
   - 新增 `tenant_agents` 表：`tenant_id`、`agent_id`、`display_name`、`persona_prompt`、`is_default`、`status`、`settings`。
   - 新增 `tenant_flow_versions` 表：`tenant_id`、`flow_name`、`version`、`status`、`definition`、`published_at`、时间戳；`definition` 存解析后的 `FlowDefinition` JSON。
   - 新增 `tenant_intent_versions` 表：`tenant_id`、`version`、`status`、`project_description`、`intents`、`published_at`、时间戳。
   - 新增 `tenant_channel_configs` 表：`tenant_id`、`channel`、`external_tenant_id`、`inbox_id`、`config`、`status`、时间戳；`config` 第一阶段允许明文渠道凭证。
   - 调整 `products` 为 `(tenant_id, id)` 租户内唯一，更新 Drizzle schema、`create-tables.ts` 和 seed/upsert target。
   - 调整 `users` 为 `(tenant_id, id)` 租户内唯一；同步修正 `conversations`、`conversation_events`、`flow_results` 对用户的引用策略，避免不同租户相同 `userId` 冲突。

3. 租户配置仓储与缓存
   - 新增 `TenantConfigStore`，提供 `getActiveTenant(tenantId)`、`getPublishedFlows(tenantId)`、`getPublishedIntents(tenantId)`、`getDefaultAgent(tenantId)`、`getChannelConfig(...)`。
   - 新增 `CachedTenantConfigStore`，使用 30-60 秒 TTL 缓存 active/published 配置。
   - 发布脚本写入前必须用现有 Zod schema 校验 Flow 和 intents；校验失败不得发布。

4. 运行时按租户解析配置
   - `RuntimeService.handleMessage()` 开始时加载 active tenant；未知或 disabled tenant 直接返回/抛出受控错误，不创建用户和会话。
   - `RuntimeContext.tenant.settings` 填充 DB 租户配置。
   - 将 `DefaultAgentRuntime` 从固定持有全局 `FlowRegistry`/intent adapter 改为按当前租户解析 published FlowRegistry 和 intent adapter。
   - `activeFlow` 和 `flowStates` 增加 `flowVersion`；启动新 Flow 时写入当前 published version，继续旧 Flow 时按 `(tenantId, flowName, flowVersion)` 取定义。
   - 未找到旧版本 Flow 时保留现有恢复能力：清理 active flow，并返回明确兜底话术。

5. Intents 与 AI 客服人设
   - 为每个租户 published intents 构造 `IntentoAdapter`；缺少全局模型配置或租户 intents 为空时降级为规则识别或租户默认客服兜底。
   - 将未知意图兜底从全局 `CUSTOMER_CHAT_AGENT_NAME` 改为租户默认 `tenant_agents`。
   - 规则 fallback 若保留，必须明确是全局兜底，不得覆盖租户已禁用的 intent。

6. 渠道多租户配置
   - 改造 `createChannelRegistry()`/`LibredeskAdapter`，不再只依赖 `LIBREDESK_*` 环境变量。
   - Webhook 验签按 route tenant、header tenant 或 inbox 查询 DB active channel config。
   - 出站发送按 `message.tenantId + channel` 查询 active channel config。
   - 未找到 active channel config 或缺少 secret/发送凭证时拒绝，并返回受控错误。

7. 产品配置
   - 保持 `ProductCatalog` 按 `tenantId` 查询。
   - 更新 seed 脚本支持指定 tenant 和租户内 product id upsert。
   - 产品工具中所有 `product_id` 解析都必须结合当前 `context.session.tenantId`。

8. 测试覆盖
   - 增加未知/禁用 tenant 被拒绝的测试。
   - 增加两个租户相同 `userId`、`sessionId`、`product_id` 不冲突的测试。
   - 增加不同租户使用不同 Flow/intents 的路由测试。
   - 增加发布新 Flow 后新会话使用新版本、旧会话继续旧版本的测试。
   - 增加 Libredesk 多租户验签、inbox 映射、出站配置选择测试。
   - 增加日志不包含渠道 secret 的安全回归测试或可验证断言。

## 风险与处理

- 数据迁移会触及 `users`、`products` 主键和外键，实施前必须先备份，并为现有 `default` 数据写迁移脚本。
- 租户完整自定义 Flow 自由度高，必须在发布脚本中严格校验状态、初始状态、工具名和 intent 映射。
- 明文存储渠道凭证有安全风险；第一阶段必须至少做到日志脱敏和最小 DB 权限，后续应升级为应用层加密或外部密钥库。
- 配置 TTL 会带来短暂延迟；发布脚本应输出 published version，便于排查运行时使用版本。

## 验证步骤

1. `pnpm db:init` 或迁移脚本可在空库创建全部新表。
2. seed 两个租户，各自写入 agent、flows、intents、products、Libredesk channel config。
3. `pnpm build` 通过。
4. `pnpm test:run` 通过。
5. 手工调用 `/api/chat` 验证不同 tenant 同一句话进入不同流程或回复。
6. 手工构造 Libredesk webhook 验证不同 tenant/inbox 使用各自 secret。

## 不在第一阶段范围

- 租户自助管理后台。
- 租户级模型 API Key、计费、限流和用量统计。
- 外部真实坐席账号路由。
- 配置发布的实时推送失效缓存机制。
