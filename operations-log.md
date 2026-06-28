# Operations Log

| 时间 | 操作 | 结果 |
| --- | --- | --- |
| 2026-06-17 19:10 CST | 读取 `.kilo/plans/conversational-workflow-engine.md` | 已确认实施计划与边界。 |
| 2026-06-17 19:11 CST | 创建根目录应用工程目录结构 | 已创建 `src/`、`flows/`、`test/` 等目录，未修改 `.kilo/node_modules`。 |
| 2026-06-17 19:12 CST | 创建 Node/TypeScript 工程配置 | 已添加 `package.json`、`tsconfig.json`、`vitest.config.ts`、`drizzle.config.ts`、`.env.example`。 |
| 2026-06-17 19:18 CST | 实现核心源码 | 已添加 Runtime、Flow、FSM、Stack、Slot、Intent、Knowledge、Tool、Agent、Storage、Drizzle、Fastify API 模块。 |
| 2026-06-17 19:19 CST | 添加 YAML Flow 与单元测试 | 已添加 `return_product.yaml`、`query_shipping.yaml` 和 10 个 Vitest 测试文件。 |
| 2026-06-17 19:19 CST | 执行 `npm install` | 首次失败，npm registry 响应体 integrity 校验不一致。 |
| 2026-06-17 19:21 CST | 执行 `npm cache clean --force && npm install` | 超过 120 秒被终止，未生成根目录 `node_modules`。 |
| 2026-06-17 19:26 CST | 执行 `npm install --ignore-scripts --no-audit --no-fund` | 成功安装 129 个包并生成根目录依赖。 |
| 2026-06-17 19:28 CST | 执行 `npm run build` | 首次失败，原因是 `ioredis` 在 NodeNext 下导入方式不兼容。 |
| 2026-06-17 19:29 CST | 修复 `ioredis` 导入并重新构建 | `npm run build` 通过。 |
| 2026-06-17 19:30 CST | 执行 `npm run test:run` | 首次 10 个测试文件中 1 个失败，定位为 `RegexExtractor` 金额和手机号正则边界问题。 |
| 2026-06-17 19:31 CST | 修复槽位正则并重新验证 | `npm run build` 与 `npm run test:run` 均通过，10 个测试文件、15 个测试全部通过。 |
| 2026-06-17 19:32 CST | 更新 README | 已补充架构、目录、环境变量、安装、构建、测试、运行、Drizzle、Flow DSL、Tool、Intent 和 Knowledge 扩展说明。 |
| 2026-06-17 19:36 CST | 执行独立 QA/Fidelity review | 发现 `npm start` 构建入口错误、PostgreSQL 事件写入缺少 conversation 记录、裸订单号提取、Intento 异常降级等风险。 |
| 2026-06-17 19:38 CST | 修复 review 发现的问题 | 已修正 `npm start` 指向 `dist/src/server.js`，Postgres event store 写事件前确保 `conversations` 记录存在，忽略非法 conversationId 元数据，支持裸订单号，Intento 网络异常降级为未识别。 |
| 2026-06-17 19:39 CST | 重新执行 `npm run build && npm run test:run` | 全部通过，10 个测试文件、17 个测试全部通过。 |
| 2026-06-17 19:39 CST | 验证 `npm start` | 受控后台进程成功启动并监听 `http://127.0.0.1:3000`，验证后已停止。 |
| 2026-06-17 19:40 CST | 添加根目录 `.gitignore` | 已忽略 `node_modules/`、`dist/`、`drizzle/`、`.env` 等本地依赖、构建和敏感配置产物。 |
| 2026-06-17 19:53 CST | 接入 `AgentRuntime` 为统一决策层 | 已新增 `AgentPlan`，`DefaultAgentRuntime` 负责 active flow、slot、intent、interrupt、knowledge fallback 决策，`RuntimeService` 改为执行计划。 |
| 2026-06-17 19:57 CST | 执行 AgentRuntime 改造后验证 | `npm run build` 通过；`npm run test:run` 通过，10 个测试文件、18 个测试全部通过。 |
| 2026-06-17 20:05 CST | 修复 AgentRuntime 复核问题 | 已新增 `clear_active_flow` 决策，避免无效 active flow 卡死；active flow 缺槽位时优先识别不同新意图，避免新意图被旧流程吞掉。 |
| 2026-06-17 20:07 CST | 增强中断槽位继承与回归测试 | `interrupt_flow` 现在携带已抽取槽位，新流程启动后可直接消费当前消息中的槽位；新增端到端测试。 |
| 2026-06-17 20:08 CST | 执行最终验证 | `npm run build` 通过；`npm run test:run` 通过，10 个测试文件、21 个测试全部通过。 |
| 2026-06-17 20:12 CST | 补充 LLM 配置 | 已新增 `LLM_PROVIDER`、`LLM_ENDPOINT`、`LLM_API_KEY`、`LLM_MODEL`、`LLM_TIMEOUT_MS` 环境变量，接入通用 HTTP LLM slot provider，不绑定具体 SDK。 |
| 2026-06-17 20:16 CST | 验证 LLM 配置变更 | `npm run build` 通过；`npm run test:run` 通过，10 个测试文件、21 个测试全部通过。 |
| 2026-06-17 21:06 CST | 升级机会式多槽位填充 | AgentRuntime 已改为抽取当前 Flow 所有缺失 slot；问 A 答 B 时会保存 B 并继续追问 A，后续到 B 时自动跳过。 |
| 2026-06-17 21:06 CST | 升级中断前 slot 保存 | `interrupt_flow` 已拆分 `currentFlowSlots` 和 `targetFlowSlots`，中断前先保存当前 Flow slot，再启动目标 Flow 并写入目标 Flow 可用 slot。 |
| 2026-06-17 21:07 CST | 验证机会式填槽变更 | `npm run build` 通过；`npm run test:run` 通过，10 个测试文件、23 个测试全部通过。 |
| 2026-06-22 11:14 CST | 新增多渠道客服接入改造计划 | 已写入 `.kilo/plans/multi-channel-integration.md`，覆盖 Libredesk、企业微信客服、微信公众号的统一异步接入方案。 |
| 2026-06-22 11:43 CST | 实现 MVP 多渠道接入：统一模型与适配器 | 新增 `src/types/channel.ts`（NormalizedIncomingMessage、OutboundMessage、toIncomingMessage），`src/channels/adapter.ts`（ChannelAdapter 接口），`src/channels/registry.ts`（ChannelRegistry），`src/channels/libredesk/libredesk.adapter.ts`（验签/解析/send），`src/channels/channel-container.ts`。 |
| 2026-06-22 11:43 CST | 实现 MVP 多渠道接入：异步队列与 Worker | 新增 `src/queue/message-queue.ts`（BullMQ 入队 + jobId 幂等），`src/queue/message-worker.ts`（BullMQ Worker），`src/queue/message-processor.ts`（去重→Runtime→适配器发送），`src/queue/message-deduplicator.ts`（messageId 去重）。安装 bullmq 依赖（26 个新增包）。 |
| 2026-06-22 11:43 CST | 实现 MVP 多渠道接入：Webhook 控制器 | 新增 `src/api/channel-webhook.controller.ts`（POST /api/channels/:channel/webhook → 验签 → 入队 → 202），更新 `src/app.ts` 支持可选 channels+queue 注入，更新 `src/config/env.ts` 补充 Libredesk 环境变量。 |
| 2026-06-22 11:43 CST | 修复 BullMQ ioredis 类型冲突 | `exactOptionalPropertyTypes` 下 BullMQ 内置 ioredis 类型与项目 ioredis 类型不兼容，改用 `connection: { url }` 字符串方式创建 Queue/Worker；Libredesk 配置可选字段显式标注 `| undefined`。 |
| 2026-06-22 11:56 CST | 编写多渠道集成测试 | 新增 `test/channel-adapter.test.ts`（10 个测试：Libredesk normalize/verify/send、Registry、toIncomingMessage），`test/channel-processor.test.ts`（5 个测试：去重、Runtime→send 链路、缺失渠道报错），`test/channel-webhook.test.ts`（3 个测试：404/401/202 入队）。 |
| 2026-06-22 11:56 CST | 验证 MVP 构建与测试 | `npm run build` 通过；`npm run test:run` 通过，14 个测试文件、56 个测试全部通过（新增 18 个测试，无回归）。 |
| 2026-06-22 12:16 CST | 修复多渠道 MVP review 问题 | 已修复 Libredesk 未知 tenant/无 secret 验签绕过、raw body 签名、`message.created` 过滤、出站 timeout、成功后去重、Redis 持久幂等、同 session 串行锁、Webhook 错误边界、BullMQ jobId 安全化和 `ChannelType` 运行时约束。 |
| 2026-06-22 12:16 CST | 补充多渠道安全与可靠性测试 | 新增未知 tenant 拒绝、无 secret 拒绝、raw body 签名、配置 fail fast、发送失败不标记完成、同 session 串行、队列异常 503 等回归测试，并同步 `.env.example` 的 Libredesk 配置。 |
| 2026-06-22 12:25 CST | 修复多渠道第二轮复核问题 | 已将可选字符串环境变量空值转为 `undefined`，防止空 secret 启用 Libredesk；Libredesk tenant 解析与消息解析解耦；BullMQ jobId 改为每次投递唯一，避免失败终态阻塞同消息重投；队列入队和 worker 消费入口均校验 `NormalizedIncomingMessage`。 |
| 2026-06-22 12:25 CST | 执行最终验证 | `npm run build` 通过；`npm run test:run` 通过，14 个测试文件、66 个测试全部通过。 |
| 2026-06-22 13:28 CST | 增强 Libredesk webhook 调试日志 | 已在 webhook controller 和 Libredesk adapter 验签路径打印 headers、body、raw body、tenant 解析结果、配置命中、webhook secret、实际签名、期望签名和入队消息，便于测试环境定位 401。 |
| 2026-06-22 13:48 CST | 调整 Libredesk webhook 为 URL 租户路由 | 已移除 `/api/channels/libredesk/webhook` 旧入口，统一使用 `/api/channels/libredesk/:tenantId/webhook`；Libredesk adapter 优先使用 URL tenantId 验签，并兼容当前 `event + payload` 真实 webhook 结构。 |
| 2026-06-22 13:48 CST | 验证 URL 租户路由改造 | `npm run build` 通过；`npm run test:run` 通过，14 个测试文件、69 个测试全部通过。 |
| 2026-06-22 14:09 CST | 修复 Libredesk 回发接口适配 | 根据 Libredesk 源码确认 `/api/v1/conversations/{cuuid}/messages` 需要 HTTP Basic Auth 和 `message` 字段，已将回发从 `x-api-key/x-api-secret + content` 改为 `Authorization: Basic base64(apiKey:apiSecret)` + `{ message, sender_type: "agent" }`，并补充 worker/send 失败日志。 |
| 2026-06-22 14:18 CST | 拆分入站处理与出站发送队列 | 已新增 outbound BullMQ queue、`OutboundMessageProcessor` 和 `BullMqOutboundMessageWorker`；入站 worker 只执行 Runtime/LLM 并入队 `OutboundMessage`，出站 worker 单独负责渠道发送，发送失败只重试 outbound job，不再重跑 Runtime/LLM。 |
| 2026-06-22 14:18 CST | 增强出站调试日志与回归测试 | 已打印 outbound enqueue、outbound worker、Libredesk send request/response 的完整测试环境数据；新增回归测试确认出站发送失败后重复入站消息会跳过 Runtime。`npm run build` 与 `npm run test:run` 均通过，14 个测试文件、72 个测试全部通过。 |
| 2026-06-22 14:41 CST | 修复 LLM 返回 null 槽位导致工具失败 | 已将 `null` 槽位视为缺失值：槽位合并跳过 `null`，FSM 将 `null` 当作未填，工具执行前过滤 `null/undefined` 输入，工具输出映射也跳过 `null`，避免 `usage_scenario: null` 触发 ZodError。 |
| 2026-06-22 14:41 CST | 验证 null 槽位修复 | `npm run build` 通过；`npm run test:run` 通过，14 个测试文件、74 个测试全部通过。 |
| 2026-06-22 15:26 CST | 修复启动 Flow 时初始槽位丢失 | 已将 `start_flow` 扩展为携带 `initialSlots`，`RuntimeService.startFlow()` 创建 active flow 后立即合并初始槽位，避免 `claude 有么？` 已识别 `product_spec=claude` 但仍追问模型通道。 |
| 2026-06-22 15:26 CST | 验证初始槽位修复 | 已补充 AgentRuntime 与 RuntimeService 回归测试；`npm run build` 通过；`npm run test:run` 通过，14 个测试文件、76 个测试全部通过。 |
| 2026-06-22 15:33 CST | 修复产品表初始化缺失 | 已将 `products` 表和 `idx_products_tenant_status_category` 索引加入 `src/db/create-tables.ts`，解决 `npx tsx etc/seed-products.ts` 报 `关系 "products" 不存在`。 |
| 2026-06-22 15:38 CST | 修复商品查询流程循环与无效追问 | 已将 `query_product` 的多结果分支改为直接展示产品列表；`RuntimeService` 支持工具返回 `{ reply }` 后立即回复；FSM 仅对无 slot/tool 的纯提示状态返回 prompt，避免跳过提示或误拦截已填槽位状态。 |
| 2026-06-22 15:38 CST | 验证商品查询流程修复 | 已补充 `Claude 有么` 直接返回商品信息的回归测试；`npm run build` 通过；`npm run test:run` 通过，14 个测试文件、78 个测试全部通过。 |
| 2026-06-22 15:42 CST | 优化商品查询回复模板 | 已将 `formatProductReply` 默认模板改为自然客服话术，区分单个/多个匹配通道，按名称、规格、价格、库存/并发、说明展示，并追加测试额度/跑量引导。 |
| 2026-06-22 15:42 CST | 验证商品查询模板优化 | `npm run build` 通过；`npm run test:run` 通过，14 个测试文件、78 个测试全部通过。 |
| 2026-06-22 15:54 CST | 补充问候意图流程 | 新增 `flows/greeting.yaml`，为 `greeting` 意图返回平台能力介绍和用户引导，避免用户发送“你好”时识别到意图但找不到对应 Flow。 |
| 2026-06-22 15:54 CST | 验证问候回复流程 | 已补充 RuntimeService 回归测试；`npm run build` 通过；`npm run test:run` 通过，14 个测试文件、79 个测试全部通过。 |
| 2026-06-22 16:03 CST | 修复 dev 服务 Ctrl+C 无法退出 | 已将 server shutdown 改为 `process.once` 信号处理，增加重复关闭保护，关闭 Fastify、inbound/outbound worker、queue、deduplicator 和 session lock 后显式 `process.exit`。 |
| 2026-06-22 16:03 CST | 验证 shutdown 修复 | `npm run build` 通过；`npm run test:run` 通过，14 个测试文件、79 个测试全部通过。 |
| 2026-06-22 16:53 CST | 接入未知意图售前客服兜底 | 已将意图识别失败从 knowledge/RAG fallback 改为售前客服私聊回复；新增可选 OpenAI 兼容 `CUSTOMER_CHAT_*` 配置，未配置或失败时返回固定售前话术。 |
| 2026-06-22 16:59 CST | 验证未知意图售前客服兜底 | `npm run build` 通过；`npm run test:run` 通过，14 个测试文件、80 个测试全部通过。 |
| 2026-06-22 17:16 CST | 配置售前客服编号人设 | 新增 `CUSTOMER_CHAT_AGENT_NAME`，默认 `客服 010`；固定兜底话术与 LLM system prompt 均使用该客服名称，避免回复“线上客服助手”。 |
| 2026-06-22 17:16 CST | 验证售前客服编号人设 | `npm run build` 通过；`npm run test:run` 通过，14 个测试文件、81 个测试全部通过。 |
| 2026-06-22 18:35 CST | 实施多租户运行时第一阶段改造 | 已新增租户、租户客服、Flow 版本、Intent 版本、渠道配置表；`users` 和 `products` 改为 `(tenant_id, id)` 主键；新增 DB/TTL 租户配置仓储，Runtime 按 active tenant、published Flow/Intent 和默认客服运行，Flow session 写入 `flowVersion`。 |
| 2026-06-22 18:35 CST | 改造 Libredesk 多租户渠道配置与安全日志 | Libredesk 支持从 DB active channel config 按 route/header/inbox 解析验签和出站配置；删除 `webhookSecret`、`apiKey`、`apiSecret` 日志输出；seed 产品 upsert 改为 `(tenant_id, id)`。 |
| 2026-06-22 18:36 CST | 增加租户配置发布脚本 | 新增 `tenant:publish`，通过现有 Flow loader 和 Intent Zod schema 校验后写入 tenant、default agent、published flow/intents 和 Libredesk channel config。 |
| 2026-06-22 18:37 CST | 补充未知租户 HTTP 受控错误 | `/api/chat` 对未知或禁用租户返回 `403 tenant_not_active`，Runtime 内部使用 `TenantNotActiveError`，避免表现为普通 500。 |
| 2026-06-22 18:37 CST | 验证多租户运行时改造 | `pnpm build` 因本机 pnpm ignored build scripts 策略在依赖状态检查阶段失败，改用同等 `npm run build` 通过；`npm run test:run` 通过，14 个测试文件、86 个测试全部通过。 |
| 2026-06-22 19:17 CST | 优化 GoodChip 店铺回复口吻 | 已将 `etc/goodchip/flows` 固定话术改为淘宝店主口语，并约束 LLM `reply_hint` 与售前兜底回复避免 AI 助手腔；GoodChip 配置校验与 `npm run build` 通过。 |
| 2026-06-22 19:34 CST | 增强 GoodChip 真人确认流程 | 已为 GoodChip 批量采购、退换货、技术支持流程增加客户姓氏采集、X总称呼、信息复述确认和修改分支；Runtime 支持 `$slots.xxx` prompt 插值；补齐批采/技术支持内置工具和确认槽位归一化；`npm run build` 与 `npm run test:run` 通过，14 个测试文件、87 个测试全部通过。 |
| 2026-06-23 14:54 CST | 生成 GoodChip 产品配置与导入脚本 | 已基于淘宝店铺公开分类和公告生成 `etc/goodchip/products.json`，增强 `etc/seed-products.ts` 支持 `{ source, products }` 配置对象，并将 `npm run products:seed` 指向通用脚本；同时修正 GoodChip 产品查询工具入参与电子产品回复模板；配置校验、`npm run build` 与 `npm run test:run` 通过，14 个测试文件、87 个测试全部通过。 |
| 2026-06-23 19:55 CST | 新增 GoodChip Patchright 商品抓取链路 | 已新增 `etc/goodchip/product-sources.json` 与 `etc/scrape-goodchip-products.ts`，默认生成候选 `products.generated.json`，仅在 `--apply` 且 schema 校验、商品数校验通过后覆盖正式 `products.json`；脚本读取预登录浏览器用户数据目录，不处理账号密码登录。 |
| 2026-06-23 19:55 CST | 更新抓取依赖、脚本和本地配置 | 已安装 `patchright` 开发依赖，新增 `products:scrape:goodchip` 和 `products:scrape:goodchip:apply`，补充 `.env.example` 抓取/清洗环境变量，并忽略浏览器登录态、原始快照、临时目录和候选生成文件。 |
| 2026-06-23 19:55 CST | 验证 GoodChip 抓取链路改造 | `npm run products:scrape:goodchip -- --validate-config` 通过；抓取脚本独立 TypeScript 检查通过；`npm run build` 通过；`npm run test:run` 通过，14 个测试文件、87 个测试全部通过。因当前未配置预登录淘宝浏览器目录，未执行真实页面抓取。 |
| 2026-06-23 20:04 CST | 修复 GoodChip 抓取链路审查问题 | 已将分类/商品抓取失败写入 `source.limitations`，使部分失败结果标记为 `partial`；限制候选输出必须在 `etc/goodchip/` 下，`--apply` 只能覆盖 `etc/goodchip/products.json`；新增 `products:scrape:goodchip:typecheck`。 |
| 2026-06-23 20:04 CST | 重新验证 GoodChip 抓取链路修复 | `npm run products:scrape:goodchip -- --validate-config` 通过；`npm run products:scrape:goodchip:typecheck` 通过；`npm run build` 通过；`npm run test:run` 通过，14 个测试文件、87 个测试全部通过。 |
| 2026-06-23 20:16 CST | 收敛商品抓取配置与脚本名 | 已将 `type: taobao`、`url`、`USER_DATA_DIR`、`HEADLESS: false` 写入 `etc/goodchip/product-sources.json`，脚本改为从配置读取浏览器目录和 HEADLESS；`package.json` 移除 GoodChip 专用抓取别名，仅保留 `products:scrape`、`products:scrape:apply`、`products:scrape:typecheck`。 |
| 2026-06-23 20:16 CST | 验证通用商品抓取脚本 | `npm run products:scrape -- --validate-config` 通过；`npm run products:scrape:typecheck` 通过；`npm run build` 通过。 |
| 2026-06-23 20:21 CST | 重命名通用商品抓取脚本 | 已将 `etc/scrape-goodchip-products.ts` 重命名为 `etc/scrape-products.ts`，同步更新 `package.json` 脚本引用和脚本 usage 文案。 |
| 2026-06-23 20:30 CST | 明确分类页到商品详情抓取配置 | 已将 `etc/goodchip/product-sources.json` 的 `categoryUrls` 改为 `categories`，每个分类配置 `url`，`etc/scrape-products.ts` 从分类 URL 发现 item URL、去重后遍历详情页抽取商品数据；配置校验、抓取脚本类型检查和 `npm run build` 均通过。 |
| 2026-06-23 20:38 CST | 统一商品清洗环境变量命名 | 已将通用抓取脚本的 AI 清洗环境变量从 `GOODCHIP_CLEANER_*` 改为 `PRODUCT_CLEANER_*`，同步更新 `.env.example` 和脚本提示文案。 |
| 2026-06-27 18:56 CST | 补齐多租户运行时计划缺口 | 已将租户默认客服 `persona_prompt` 传入 AI 客服兜底、将规则 intent fallback 限制在租户 published intents 内、支持 Libredesk `external_tenant_id` 查找、收敛 webhook/adapter 敏感日志、并在产品下单/测试额度工具中按当前 tenant 校验 `product_id`。 |
| 2026-06-27 18:57 CST | 验证多租户补齐变更 | `pnpm build` 通过；`pnpm test:run` 通过，14 个测试文件、92 个测试全部通过。 |
| 2026-06-27 19:54 CST | 实施 Admin API 与后台账号会话 | 已新增 `admin_accounts`、`admin_sessions`、`tenant_provider_configs`、`tenant_tool_definitions` 表 schema 和 `db:init` SQL；新增 `/api/admin` Cookie 会话、账号、租户、概览、Flow、Intent、Tool、Provider、Conversation 端点；新增 `admin:seed` 初始化平台管理员命令。 |
| 2026-06-27 19:54 CST | 改造 admin 前端登录态与租户上下文 | 已将前端从 `x-admin-token` 主流程切到 `credentials: "include"`；新增 `/login`、`AuthProvider`、受保护路由、共享 `TenantProvider`、侧栏账号区与登出；修正 Flow validate body、Tenant POST、Provider 敏感字段和各页面 tenantId 透传。 |
| 2026-06-27 19:55 CST | 验证 Admin API 实施 | `pnpm --filter convo-admin build` 通过；`pnpm run build` 通过；`pnpm run test:run` 通过，15 个测试文件、94 个测试全部通过，并新增 Admin API 未登录/Content-Type 边界测试。 |
| 2026-06-28 12:56 CST | 读取商品 URL 导入实施计划 | 已确认 `.kilo/plans/1782558896486-product-url-import-plan.md` 为本轮实现来源，范围覆盖商品导入、商品维护、旧 CLI/JSON 清理和本地验证。 |
| 2026-06-28 13:15 CST | 新增商品导入后端基线 | 已添加 `product_import_sources`、`product_import_jobs`、`product_import_preview_items` schema 与 `db:init` SQL，新增商品导入 adapter registry、淘宝 URL 校验、preview diff/apply、BullMQ queue/worker 和 Product Admin API。 |
| 2026-06-28 13:22 CST | 清理旧商品 CLI/JSON 链路 | 已删除 `etc/scrape-products.ts`、`etc/seed-products.ts`、`etc/goodchip/product-sources.json`、`etc/goodchip/products.json`，并移除 `products:seed` 与 `products:scrape*` scripts。 |
| 2026-06-28 13:32 CST | 新增后台商品页面 | 已添加 Products 列表、URL 导入创建、导入任务预览、商品详情维护页面和侧栏导航；前端契约与 endpoints 已补齐 product import / products API。 |
| 2026-06-28 13:35 CST | 补充商品导入测试 | 已新增淘宝 URL normalize/itemId 纯函数测试和 Product Admin 未登录边界测试。 |
| 2026-06-28 13:46 CST | 执行商品导入本地验证 | `pnpm run build` 通过；`pnpm run test:run` 通过，16 个测试文件、96 个测试全部通过；`pnpm --filter convo-admin typecheck` 通过；`pnpm --filter convo-admin build` 通过。 |
| 2026-06-28 14:42 CST | 新增后台 Channels 配置 | 已添加 `/api/admin/channels` capabilities/list/detail/save API，Libredesk 支持后台保存 webhook secret、API 凭证、inbox、external tenant 和 timeout，企业微信、微信公众号、Telegram 以 disabled 能力返回。 |
| 2026-06-28 14:45 CST | 调整运行配置说明 | `PRODUCT_CATALOG_DRIVER` 默认改为 `postgres`，`.env.example` 标注 `INTENTO_INTENTS_CONFIG` 仅为 `tenant:publish` 初始化导入，Libredesk 环境变量仅作初始化导入，正式配置优先后台维护。 |
| 2026-06-28 14:47 CST | 新增 Channels 前端页面与测试 | 已添加 `/channels` 页面、前端契约和 endpoints；新增 Channel Admin 未登录边界测试。 |
| 2026-06-28 14:50 CST | 执行 Channels 配置本地验证 | `pnpm run build` 通过；`pnpm run test:run` 通过，17 个测试文件、97 个测试全部通过；`pnpm --filter convo-admin typecheck` 通过；`pnpm --filter convo-admin build` 通过。 |
| 2026-06-28 14:58 CST | 删除旧租户发布与 Libredesk 环境变量入口 | 已移除 `tenant:publish` script、`etc/publish-tenant-config.ts`、`INTENTO_INTENTS_CONFIG` 和运行时 `LIBREDESK_*` 配置；Libredesk 正式配置统一走后台 Channels 页面与 `tenant_channel_configs`。 |
| 2026-06-28 15:03 CST | 验证旧初始化入口清理 | `pnpm run build` 通过；`pnpm run test:run` 通过，17 个测试文件、94 个测试全部通过；`pnpm --filter convo-admin typecheck` 通过；`pnpm --filter convo-admin build` 通过。 |
| 2026-06-28 18:47 CST | 收敛租户后台配置表单 | 已将租户编辑页普通区简化为名称、只读租户 ID 和状态；隐藏 LLM/Knowledge Provider ID；将 Adapter、Flow 覆盖和高级变量移入高级设置；端到端试运行改为健康检查文案。 |
| 2026-06-28 18:48 CST | 验证租户后台表单收敛 | `pnpm --filter convo-admin typecheck` 通过；`pnpm --filter convo-admin build` 通过。 |
| 2026-06-28 18:53 CST | 设置租户默认 Adapter 与租户管理员入口 | 已将新租户默认 `adapterBinding` 改为 `intento`，Intent 路由默认值改为除显式 `rule` 外使用 `intento`；租户详情页新增平台管理员可用的租户管理员账号创建与查看入口。 |
| 2026-06-28 18:54 CST | 验证租户登录入口变更 | `pnpm run build` 通过；`pnpm run test:run` 通过，17 个测试文件、94 个测试全部通过；`pnpm --filter convo-admin typecheck` 通过；`pnpm --filter convo-admin build` 通过。 |
| 2026-06-28 19:11 CST | 收紧租户管理员权限边界 | 已禁止租户管理员访问租户管理、系统健康、系统设置、LLM/Knowledge Provider 与 Intento 配置；Overview 对租户管理员只返回自身租户业务指标和最近事件；前端导航和直达路由同步按角色过滤。 |
| 2026-06-28 19:12 CST | 验证租户权限收紧 | `pnpm run build` 通过；`pnpm run test:run` 通过，17 个测试文件、94 个测试全部通过；`pnpm --filter convo-admin typecheck` 通过；`pnpm --filter convo-admin build` 通过。 |
| 2026-06-28 19:28 CST | 调整 Intento 参数与租户业务上下文 | 已从 Intento HTTP 调用中移除 `temperature` 请求参数；系统 Intents 页面移除 Temperature、Query Expansion 和 Project Description 配置；新增租户可编辑的“业务上下文”页面，并让运行时 Intento 优先使用该字段作为业务背景。 |
| 2026-06-28 19:29 CST | 验证 Intento 与业务上下文调整 | `pnpm run build` 通过；`pnpm run test:run` 通过，17 个测试文件、94 个测试全部通过；`pnpm --filter convo-admin typecheck` 通过；`pnpm --filter convo-admin build` 通过。 |
