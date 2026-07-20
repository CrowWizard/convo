# Operations Log

| 时间 | 操作 | 结果 |
| --- | --- | --- |
| 2026-07-20 20:37 CST | 修复商品对比重复追问 | 新增 `compareProducts` 全局内置 Tool，优先复用最近展示的两款商品，直接返回参数、价格和库存；tenant-2 新增并发布 `product_compare` Flow；`listActiveProducts` 结果写入 `matched_products`。构建、Admin 类型检查、244 个测试和差异检查通过。 |
| 2026-07-20 20:32 CST | 修复 listActiveProducts 商品回复渲染 | Tool 成功返回商品但原 Flow 只显示静态 prompt；已在 Tool Loop 中为 `listActiveProducts` 生成商品名称、规格/简介和兴趣追问，并保留现有 Tool 回复链路。tenant-2 published greeting/query_product 已配置 `limit=2`。构建、Admin 类型检查、244 个测试和差异检查通过。 |
| 2026-07-20 20:24 CST | 精简全局商品目录 Tool | `listActiveProducts` 现在最多返回 2 个商品，按 `featured`、`recommendationRank`、名称排序，并返回 `totalCount`、`shownCount`、`hasMore`；后台 Tools 列表新增只读全局内置 `listActiveProducts` 和 `searchProducts`。构建、Admin 类型检查、Tool 测试和差异检查通过。 |
| 2026-07-20 20:12 CST | 补充商品目录列表工具 | 新增 `listActiveProducts`，按当前租户列出 active 商品并写入商品证据；tenant-2 的 `greeting`、`query_product` 草稿已改为调用该工具。后端构建、Admin 类型检查、相关测试和差异检查通过。 |
| 2026-07-20 20:10 CST | 按 tenant-2 Intent 重建 Flow | 已读取 tenant-2 已发布 Intent：`greeting`、`query_product`、`product_price_inquiry`、`product_guarantee_inquiry`；删除该租户全部 Flow 版本后重建 4 个同名 draft。当前两款智能戒指商品保留不变。发现现有商品工具缺少 `listActiveProducts`，新草稿发布前仍需补充该工具才能真实列出商品。 |
| 2026-07-20 19:18 CST | 修复首次问候异常回复 | 新会话无 active Flow/历史任务时返回“您好，我在的，请问有什么可以帮您？”；已有任务时保留继续上下文回复；闲聊固定回复绕过“我帮您确认到”事实前缀。`pnpm run build`、Admin 类型检查、Agent/Skill 测试和全量测试通过。 |
| 2026-07-20 19:08 CST | 调整手动生成租户服务 Flow 版本策略 | 手动点击生成时，已有 `service_inquiry`、`service_request`、`service_price_inquiry` 会按各自最大版本号递增创建 draft；不再跳过已有 Flow。运行时仍只读取 published 版本，草稿未发布不影响当前线上版本。构建、Admin 类型检查、相关测试和差异检查通过。 |
| 2026-07-20 19:01 CST | 修正 API 同步后的 Flow 生成依据 | 同步商品应用完成后读取当前租户 active 商品列表和 businessContext，提取商品分类及 serviceFields，调用推荐服务 Flow 工厂生成 `service_inquiry`、`service_request`、`service_price_inquiry`，仅补充缺失 Flow。构建、Admin 类型检查、相关测试和差异检查通过。 |
| 2026-07-20 18:47 CST | 修复 API 同步失败状态与密钥脱敏 | 指定任务失败原因是商品已应用 2 条后，自动生成租户服务 Flow 时发生唯一键冲突；已改为 `onConflictDoNothing`，避免 Flow 已存在导致同步失败。API Key 中间脱敏固定为 6 个 `*`。验证通过。 |
| 2026-07-20 18:45 CST | 增加 API 同步配置修改与 Key 脱敏 | 已保存配置新增“修改配置”，API Key 按前 3 位、后 3 位显示，中间使用 `*`；修改保存统一更新 API 同步配置，不再创建一次性普通导入任务。后端构建、Admin 类型检查和差异检查通过。 |
| 2026-07-20 18:36 CST | 优化 API 同步配置展示 | 在已保存配置区域增加“立即同步”按钮，API 地址、API Key、同步间隔和下次同步时间改为分行展示；Admin 类型检查和差异格式检查通过。 |
| 2026-07-20 18:32 CST | 排查 API 同步更新 0 条 | 修复历史记录统计在缺少 `appliedCount` 时显示 0 的问题；扩展 API 返回解析支持 `result.list`、`rows`、嵌套 `data` 等结构，继续携带 `updatedAfter` 查询参数；构建、后台类型检查、商品导入测试和差异检查通过。 |
| 2026-07-20 18:28 CST | 完善 API 同步导入 | “后台同步导入”更名为“API同步导入”；同步配置改为持久保存并展示下次同步时间、密钥脱敏和历史执行记录；`store_api` 同步成功后直接应用商品服务列表，按更新商品信息，并在缺少租户服务 Flow 时自动生成。 |
| 2026-07-20 18:28 CST | 验证 API 同步导入 | `pnpm run build`、`pnpm --filter convo-admin typecheck`、商品导入测试和 `git diff --check` 通过。 |
| 2026-07-20 18:11 CST | 移除服务端链接导入中的 store_api | 服务端链接导入平台列表现在过滤 `store_api`，`store_api` 仅用于独立的后台同步导入。Admin 类型检查和差异格式检查通过。 |
| 2026-07-20 18:08 CST | 恢复服务端链接导入并新增后台同步导入 | 快照导入、服务端链接导入保持原有淘宝抓取字段与任务流程；新增独立后台同步导入标签，支持 API 地址、API Key、同步间隔配置。同步完成后租户缺少服务 Flow 时自动创建草稿。 |
| 2026-07-20 18:08 CST | 验证导入页面与同步逻辑 | `pnpm run build`、`pnpm --filter convo-admin typecheck`、商品导入测试及 `git diff --check` 通过。 |
| 2026-07-20 17:47 CST | 调整服务端链接导入为商品同步配置 | 后台服务端链接导入新增 API 地址、API Key、店铺 ID、同步间隔字段，保存后立即同步并由服务端按周期执行；移除无关的淘宝抓取参数，API Key 使用密码输入。 |
| 2026-07-20 17:47 CST | 验证商品同步配置页面 | `pnpm run build`、`pnpm --filter convo-admin typecheck`、`git diff --check` 通过。 |
| 2026-07-20 17:18 CST | 新增商户商品同步 API | 新增 `store_api` 商品来源，支持商户管理员配置 API 地址、店铺 ID、Bearer Token 和同步周期；分页拉取后复用商品预览/应用链路，后台返回 Token 脱敏值。 |
| 2026-07-20 17:18 CST | 新增商品同步定时任务 | 服务启动定时扫描到期来源，创建商品导入任务并投递 BullMQ；同步结果更新来源最近同步时间，数据库初始化兼容已有表结构。 |
| 2026-07-20 17:18 CST | 验证商品同步改造 | `pnpm run build`、`pnpm --filter convo-admin typecheck`、`pnpm run test:run`（25 个测试文件、244 个测试）和 `git diff --check` 通过。 |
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
| 2026-07-06 15:34 CST | 新增飞书长连接事件订阅模式 | 已新增 `FeishuWsClientManager`，支持读取 active + `mode=websocket` 的飞书配置启动 SDK WebSocket，将 `im.message.receive_v1` 转为 `NormalizedIncomingMessage` 并入 incoming queue；新增后台长连接状态接口与飞书配置页接入模式切换。 |
| 2026-07-06 15:34 CST | 验证飞书长连接改造 | `pnpm build` / `pnpm test:run` 因本机 `ERR_PNPM_IGNORED_BUILDS` 被依赖状态检查拦截；改用 `npm run build` 通过，`npm run test:run` 通过（18 个测试文件、128 个测试），`admin npm run build` 通过。 |
| 2026-07-06 15:45 CST | 修复飞书长连接状态验证 | 已确认 SDK 会请求 `domain + /callback/ws/endpoint`，修正 `apiBaseUrl` 只传 origin，避免 `/open-apis/callback/ws/endpoint` 错误路径；连接状态改为 SDK `onReady`/`onError` 和 `getConnectionStatus` 驱动。`npm run build` 与 `npm run test:run -- test/feishu-ws-client-manager.test.ts` 通过。 |
| 2026-07-06 15:58 CST | 调整飞书后台配置表单 | 已将 App ID/App Secret 从“发送消息到飞书”移到公共“飞书应用凭证”区域，明确长连接收消息和发送回复共用同一组应用凭证；`admin npm run build` 通过。 |
| 2026-07-06 16:07 CST | 增强飞书长连接诊断日志 | 已在 `FeishuWsClientManager` 配置加载、跳过原因、domain 归一化、client start、onReady、onError、状态查询、事件 normalize 和入队路径增加安全日志，不打印 App Secret；`npm run build` 与 `npm run test:run -- test/feishu-ws-client-manager.test.ts` 通过。 |
| 2026-07-06 16:41 CST | 改造飞书长连接即时验证 | 已新增 `POST /api/admin/channels/feishu/ws/verify`，使用前端当前表单里的启用状态、接入模式、App ID、App Secret 和 API 地址验证，不读取已保存 DB 配置；前端验证按钮提交中禁用并显示明确中文错误；补充 inactive、非长连接、App ID 格式错误、缺 App Secret 和成功验证单测。`npm run build`、`npm run test:run -- test/feishu-ws-client-manager.test.ts`、`admin npm run build` 通过。 |
| 2026-07-06 17:13 CST | 改造飞书长连接控制体验 | 已新增 `connect/disconnect` 管理接口，前端按钮改为“连接/断开”并定时刷新状态；manager 记录手动断开的租户，避免定时刷新自动重连；App Secret 改为脱敏展示并移除清除多选；渠道能力 badge 显示“启用/禁用/不可配置”。`npm run build`、`npm run test:run -- test/feishu-ws-client-manager.test.ts`、`admin npm run build` 通过。 |
| 2026-07-06 17:31 CST | 完善飞书连接保存与发送测试 | 已将连接接口改为先合并保存当前表单到 `tenant_channel_configs`，脱敏或空 App Secret 不覆盖 DB 真实密钥；连接接口等待 SDK ready/error/timeout 后返回；默认飞书 API 地址不再显示；新增飞书发送测试接口和后台测试发送按钮。`npm run build`、`npm run test:run -- test/feishu-ws-client-manager.test.ts`、`admin npm run build` 通过。 |
| 2026-07-06 18:13 CST | 优化飞书发送 ID 选择与日志 | 已将飞书 `receiveIdType` 前端输入框改为下拉框，提供“会话/群组（chat_id）”和“用户（open_id）”；飞书入站 normalize 和长连接事件日志增加 `chatId/openId/userId/unionId/messageId/chatType`，方便测试时复制 ID。`npm run build`、`npm run test:run -- test/feishu-ws-client-manager.test.ts test/channel-adapter.test.ts`、`admin npm run build` 通过。 |
| 2026-07-06 18:20 CST | 修复飞书发送测试与入站过滤日志 | 已让发送测试请求携带当前下拉框选择的 `receiveIdType`，后端按该类型临时覆盖 DB 配置进行测试发送；发送失败返回明确 `feishu_send_test_failed` 错误；飞书 normalize 接受 nullable sender id 并增加过滤原因、内容预览日志，解决 `user_id: null` 导致入站 accepted=0 不明的问题。`npm run build`、飞书相关测试、`admin npm run build` 通过。 |
| 2026-07-06 18:39 CST | 放开飞书接收 ID 类型 | 已将飞书发送测试和后台表单的 `receiveIdType` 从 `chat_id/open_id` 扩展为 `chat_id/open_id/user_id/union_id/email`，并按类型更新测试接收 ID 提示和 placeholder。`npm run build` 与 `admin npm run build` 通过。 |
| 2026-07-06 20:05 CST | 收敛 Libredesk 后台配置 | 已从 Libredesk 后台表单移除 Inbox ID 和外部租户标识输入；签名密钥、API Key、API Secret 增加脱敏回显；移除清除多选；后端保存逻辑会忽略空值和含 `****` 的脱敏值，避免覆盖真实密钥；sanitize 返回 `webhookSecretMasked/apiKeyMasked/apiSecretMasked`。`npm run build` 与 `admin npm run build` 通过。 |
| 2026-07-11 17:16 CST | 修复后台意图新增规则按钮无效 | 定位为按钮直接调用 `crypto.randomUUID()`，不支持该 API 的管理端运行环境会在 state 更新前抛错；改为带 `getRandomValues` 和本地兜底的规则追加函数，补充回归测试。`admin pnpm typecheck`、定向测试与生产构建通过。 |
| 2026-07-11 17:36 CST | 实现租户感知的推荐服务 Flow 草稿生成 | 新增纯 factory，按租户 `businessContext`、active 商品分类和清洗后的 `serviceFields` 确定性生成三个合法 Flow；新增严格空 body、租户授权、同名跳过且不发布的 Admin POST API；FlowsPage 改为调用后端并展示 created/skipped/source/warnings。定向 factory 测试、后端 build、Admin typecheck/test 已通过。 |
| 2026-07-11 20:25 CST | 实施 ProductSnapshot 导入第一批 | 新增严格 ProductSnapshot v1 Zod schema、Snapshot Adapter 和 9 个纯函数测试；扩展 snapshot upload/preview Drizzle schema、兼容性建表 SQL、计划索引与外键，并新增可跟踪 SQL migration。`npm run test:run -- test/product-snapshot.test.ts`、`npm run build`、`git diff --check` 通过。 |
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
| 2026-06-29 13:36 CST | 接入淘宝详情页 Patchright 抽取 | 已将淘宝商品导入从纯 URL 占位扩展为 Patchright 详情页访问，抽取标题、价格、库存、SKU/参数、图片和页面文本摘要；登录/验证码/风控或字段缺失时降级为低置信度预览并写入 warnings。 |
| 2026-06-29 13:36 CST | 验证淘宝详情页抽取改造 | `pnpm run build` 通过；`pnpm vitest run test/product-import.test.ts` 通过；`pnpm run test:run` 通过，17 个测试文件、96 个测试全部通过；`pnpm --filter convo-admin typecheck` 通过；只读 smoke 未写 DB，当前 profile 打开淘宝后命中登录页，已正确降级为 `taobao-976959689814` 低置信度预览。 |
| 2026-06-29 14:16 CST | 新增 Chrome 插件快照导入方案 A | 已新增 `product_import_snapshot_sessions` 表和 Admin API，一次性 token 会话支持 Chrome 插件上传淘宝页白名单快照；上传后同步创建 `product_import_jobs` 与 `product_import_preview_items`，继续走现有预览确认与 apply 流程；后台商品导入页新增快照会话创建与插件填写信息展示；新增 `extensions/item-snapshot` MV3 插件源码。 |
| 2026-06-29 14:16 CST | 验证 Chrome 插件快照导入改造 | `pnpm run build` 通过；`pnpm --filter convo-admin typecheck` 通过；`pnpm run test:run` 通过，17 个测试文件、96 个测试全部通过；`node --check extensions/taobao-snapshot/background.js && node --check extensions/taobao-snapshot/popup.js` 通过；`git diff --check` 通过。 |
| 2026-06-29 14:25 CST | 简化 item-snapshot 插件填写项 | 已将快照会话返回值新增 `uploadCode`，后台只展示一次性 Upload Code；`item-snapshot` 插件从双字段 `Session ID` / `Upload Token` 改为单字段 Upload Code，并在本地拆分后上传。 |
| 2026-06-29 14:25 CST | 验证 item-snapshot 单码输入 | `node --check extensions/item-snapshot/background.js && node --check extensions/item-snapshot/popup.js && node --check extensions/item-snapshot/config.js` 通过；`pnpm run build` 通过；`pnpm --filter convo-admin typecheck` 通过；`pnpm run test:run` 通过，17 个测试文件、96 个测试全部通过；`git diff --check` 通过。 |
| 2026-06-29 14:29 CST | 新增 item-snapshot 构建命令 | 已新增 `scripts/build-item-snapshot.mjs` 与 `extension:item-snapshot:build`，构建时读取 `ITEM_SNAPSHOT_SERVER_ORIGIN` 生成 `dist/extensions/item-snapshot/config.js`；源码默认值仍为本地开发地址。 |
| 2026-06-29 14:29 CST | 验证 item-snapshot 构建命令 | `pnpm extension:item-snapshot:build` 通过；`ITEM_SNAPSHOT_SERVER_ORIGIN=https://admin.example.com/app pnpm extension:item-snapshot:build` 通过并规范化为 origin；`node --check`、`pnpm run build`、`pnpm --filter convo-admin typecheck` 与 `git diff --check` 通过。 |
| 2026-06-29 15:14 CST | 迁移 Chrome 插件快照导入到 Products 页面 | 已将 Chrome 插件快照导入入口从 `/products/import` 移到 `/products`；新增上传信息预览列表、手动刷新、Upload Code 有效期输入、默认 5 分钟失效和手动作废能力；后端新增快照会话列表与作废接口，列表返回关联导入任务预览摘要。 |
| 2026-06-29 15:14 CST | 验证 Products 快照导入面板 | `pnpm run build` 通过；`pnpm --filter convo-admin typecheck` 通过；`pnpm run test:run` 通过，17 个测试文件、96 个测试全部通过；`pnpm extension:item-snapshot:build` 通过；`git diff --check` 与新增区域长行检查通过。 |
| 2026-06-29 16:17 CST | 完成 Upload Code 多次上传方案 B | 已新增 `product_import_snapshot_uploads`，将 Upload Code 语义改为有效期内可多次上传；每次上传生成独立 `product_import_jobs` 并写入 upload 关联，Products 页面按会话展示多次上传预览；作废后立即失效，单次解析失败不再烧掉 Upload Code。 |
| 2026-06-29 16:17 CST | 完成插件属性采集与返回入口 | 已为商品详情、服务端 URL 导入和导入任务预览页补返回 `/products`；增强 item-snapshot 与淘宝快照解析的颜色分类、发货、销量、运费、SKU 规格提取；已执行 `pnpm db:init` 创建并回填 `product_import_snapshot_uploads`。 |
| 2026-06-29 16:17 CST | 验证 Upload Code 多次上传改造 | `pnpm run build` 通过；`pnpm --filter convo-admin typecheck` 通过；`pnpm run test:run` 通过，17 个测试文件、96 个测试全部通过；`pnpm extension:item-snapshot:build` 通过；`git diff --check` 和触达文件长行检查通过。 |
| 2026-06-30 14:57 CST | 统一商品后台中文文案与快照导入布局文案 | 已将商品导航、商品列表、商品详情和商品导入页的可见英文主文案改为中文；`Chrome 插件快照导入` 改为 `快照导入`，刷新按钮改为 `刷新`，作废且无上传记录的快照会话不再显示。 |
| 2026-06-30 14:57 CST | 验证商品后台中文文案调整 | `pnpm --filter convo-admin typecheck` 通过。 |
| 2026-06-30 15:08 CST | 调整商品导入入口与快照导入位置 | 已将商品列表页入口收敛为单个 `导入` 按钮；快照导入面板迁移到商品导入页；时效输入改为 `时效 [输入框] 分钟` 单行展示并移除“可空”提示。 |
| 2026-06-30 15:08 CST | 验证商品导入入口调整 | `pnpm --filter convo-admin typecheck` 通过。 |
| 2026-06-30 17:36 CST | 商品导入页改为双标签布局 | 已将 `快照导入` 与 `服务端链接导入` 改为页内标签页切换，默认展示快照导入，服务端链接导入仅在对应标签下渲染。 |
| 2026-06-30 17:36 CST | 验证商品导入标签页调整 | `pnpm --filter convo-admin typecheck` 通过。 |
| 2026-07-01 12:10 CST | 对照参考仓库增强 item-snapshot 插件 | 已保留 MV3 临时注入架构，新增淘宝/天猫专项标题、副标题、价格、库存、SKU、属性、主图和详情图提取；图片 URL 增加淘宝 CDN 规范化；脚本提示改为只上传命中 key 与长度，不上传脚本原文。 |
| 2026-07-01 12:10 CST | 扩展快照导入后端契约 | 已让快照 schema 接收 `siteType`、`itemId`、`subtitle`、`mainImages`、`descImages`，商品构建合并图片并将副标题优先用于描述，测试覆盖新增字段。 |
| 2026-07-01 12:10 CST | 验证插件抓取增强 | `node --check extensions/item-snapshot/popup.js && node --check extensions/item-snapshot/background.js && node --check extensions/item-snapshot/config.js` 通过；`pnpm vitest run test/product-import.test.ts` 通过；`pnpm run build` 通过；`pnpm extension:item-snapshot:build` 通过；`pnpm run test:run` 通过，17 个测试文件、96 个测试全部通过。 |
| 2026-07-01 13:18 CST | 修复 item-snapshot 注入函数作用域问题 | 已将 `collectSnapshot` 依赖的 helper 内联到函数内部，避免 `chrome.scripting.executeScript({ func })` 注入到商品页后出现 `normalizePriceText is not defined`。 |
| 2026-07-01 13:18 CST | 验证插件作用域修复 | `node --check extensions/item-snapshot/popup.js && node --check extensions/item-snapshot/background.js && node --check extensions/item-snapshot/config.js` 通过；`pnpm vitest run test/product-import.test.ts` 通过；`pnpm extension:item-snapshot:build` 通过。 |
| 2026-07-01 13:29 CST | 增强导入任务预览页 | 已将简单表格改为商品预览卡片，展示商品图、名称、规格、价格、库存、分类、描述、warnings、SKU、参数、差异字段、来源平台、Item ID 和来源链接，便于应用前审核。 |
| 2026-07-01 13:29 CST | 验证导入任务预览页增强 | `pnpm --filter convo-admin typecheck` 通过；`pnpm --filter convo-admin build` 通过。 |
| 2026-07-01 13:34 CST | 新增 item-snapshot 调试页 | 插件 popup 新增“只采集并查看调试数据”，调试采集会保存本次快照并打开扩展内 `debug.html`，展示核心字段、SKU、参数、主图、详情图、全部图片、selector 命中、脚本信号、可见文本摘要和原始 JSON；正式上传仍不包含调试字段。 |
| 2026-07-01 13:34 CST | 验证 item-snapshot 调试页 | `node --check extensions/item-snapshot/popup.js && node --check extensions/item-snapshot/debug.js && node --check extensions/item-snapshot/background.js && node --check extensions/item-snapshot/config.js` 通过；`pnpm extension:item-snapshot:build` 通过；`pnpm vitest run test/product-import.test.ts` 通过。 |
| 2026-07-01 13:56 CST | 现场调试淘宝 2025 商品详情页采集 | 已在 `DISPLAY=:99` 启动 Chrome 并通过 DevTools Protocol 调试 `https://item.taobao.com/item.htm?id=976959689814`；确认旧 selector 全部失效，新版结构可通过 `#SkuPanel_tbpcDetail_ssr2025`、`#skuOptionsArea`、`[class*=highlightPrice]`、`[class*=quantityTip]`、`#imageTextInfo-container img[data-src]` 抽取。 |
| 2026-07-01 13:56 CST | 增强新版淘宝详情页结构化提取 | 插件已改为优先抽取新版标题、价格、库存、SKU 分组、主图和详情图，图片 URL 支持去除淘宝缩略图后缀；现场验证标题为纯商品名、价格为 `￥15起`、库存为 `有货`、SKU 为 7 个真实选项、详情图为 24 张。 |
| 2026-07-01 13:56 CST | 验证新版淘宝采集修复 | `node --check extensions/item-snapshot/popup.js && node --check extensions/item-snapshot/debug.js && node --check extensions/item-snapshot/background.js` 通过；`pnpm extension:item-snapshot:build` 通过；`pnpm vitest run test/product-import.test.ts` 通过；`pnpm run build` 通过。 |
| 2026-07-01 14:15 CST | 生成商品快照审核与可回复字段治理计划 | 已新增 `.kilo/plans/20260701-product-snapshot-review-and-answerable-fields.md`，覆盖插件 V2、SKU 价格库存、商品详细参数、商户审核编辑、AI/规则字段筛选、后台预览与商品详情维护、运行时只使用可回复字段和验证方案。 |
| 2026-07-01 14:45 CST | 实施商品快照 V2 与可回复字段治理 | 已扩展 item-snapshot 与服务端 Patchright 抓取，优先解析 `__ICE_APP_CONTEXT__`，写入 `seller`、`media`、`skuDimensions`、`skuDetails`、`facts`、`rawStructuredHints`；新增本地规则清洗器，风险食品/安全字段默认不可回复且需审核；导入预览新增内联编辑和保存接口；商品详情页新增 SKU 与客服可回复字段维护；运行时商品查询只输出 approved/answerable facts 和可售 SKU。 |
| 2026-07-01 14:58 CST | 修复商品快照 V2 QA 风险 | 已补充运行时 facts 最终 deny-list，防止 `详见包装说明` 等高风险不确定字段即使被错误标记 approved 也进入客服输出；SKU 可售判断增加 `quantity=0` 与无货文案兜底；商品详情库存编辑在 0 库存时自动取消可售；上传快照顶层 schema 改为忽略未知字段以兼容旧快照。 |
| 2026-07-01 14:58 CST | 验证商品快照 V2 改造 | `node --check extensions/item-snapshot/popup.js`、`node --check extensions/item-snapshot/debug.js`、`node --check extensions/item-snapshot/background.js` 通过；`pnpm extension:item-snapshot:build` 通过；`pnpm vitest run test/product-import.test.ts test/tool-execution.test.ts` 通过；`pnpm run build` 通过；`pnpm --filter convo-admin typecheck` 与 `pnpm --filter convo-admin build` 通过；`pnpm run test:run` 通过，17 个测试文件、98 个测试全部通过。 |
| 2026-07-01 15:43 CST | 补强 SKU 价格库存可见性 | 已增强插件与服务端 `skuCore.sku2info` 解析，兼容 `cent`、`priceCent`、`originalPrice`、`activityPrice`、库存文案数字兜底；调试页新增 SKU 明细表，展示每个 `skuId` 的选项、价格、优惠价、库存数、库存文案和可售状态；修复 `即将售罄` 被误判无货的问题。 |
| 2026-07-01 15:43 CST | 验证 SKU 明细补强 | `node --check extensions/item-snapshot/popup.js && node --check extensions/item-snapshot/debug.js` 通过；`pnpm vitest run test/product-import.test.ts test/tool-execution.test.ts` 通过，2 个测试文件、12 个测试全部通过；`pnpm run build` 通过；`pnpm extension:item-snapshot:build` 通过。 |
| 2026-07-01 18:56 CST | 调整租户唯一用户名与登录账号治理 | 已将租户新建和列表中的 `Slug` 文案改为“唯一用户名”，保留其作为 tenantId/机器 ID 的含义；租户登录账号显示名默认使用基础信息里的租户名称；租户登录账号列表支持编辑显示名；后端限制每个租户暂时只能创建一个 `tenant_admin` 登录账号，前端同步禁用重复创建。 |
| 2026-07-01 18:56 CST | 验证租户账号治理改造 | `pnpm --filter convo-admin typecheck` 通过；`pnpm --filter convo-admin build` 通过；`pnpm run build` 通过；`pnpm vitest run test/admin-auth.test.ts` 通过，1 个测试文件、2 个测试全部通过。 |
| 2026-07-01 19:03 CST | 优化租户基础信息与登录账号界面 | 已按 `DESIGN.md` 的克制后台风格重排租户详情页：基础信息改为 Tenant ID 信息块 + 可维护表单，租户登录账号改为轻边框账号面板和内联显示名编辑；移除前端“每个租户只允许一个登录账号”的提示文案，仅在已有账号时隐藏重复创建入口。 |
| 2026-07-01 19:03 CST | 验证租户界面优化 | 已确认前端无“暂时每个租户只允许一个登录账号”等提示文案残留；`pnpm --filter convo-admin typecheck` 通过；`pnpm --filter convo-admin build` 通过。 |
| 2026-07-01 19:10 CST | 调整管理账号密码规则并重置租户账号密码 | 已将管理账号创建、重置密码、修改密码、前端契约、租户账号表单和 `admin:seed` 的密码最小长度从 12 位改为 8 位；已将 `wanglu@example.com` 的密码哈希更新为 `12345678` 并通过 bcrypt 校验。 |
| 2026-07-01 19:10 CST | 验证 8 位密码规则 | 已确认无 `min(12)`、`至少 12`、`password.length < 12` 残留；`pnpm run build` 通过；`pnpm --filter convo-admin typecheck` 通过；`pnpm --filter convo-admin build` 通过；`pnpm vitest run test/admin-auth.test.ts` 通过。 |
| 2026-07-01 19:17 CST | 新增商品服务手动添加入口 | 已将商品列表统一改为商品服务列表；新增 `/products/new` 手动添加页，支持普通中文表单和中文文本解析，不需要 JSON/YAML；保存时写入 `itemType`、`serviceFields`、`facts` 等 attributes，并保留现有客服可回复字段审核结构。 |
| 2026-07-01 19:17 CST | 验证商品服务手动添加入口 | 已确认前端无“商品列表”旧文案残留；`npx tsc --noEmit`（admin）通过；`npx tsc -p tsconfig.json` 通过；`npx vite build`（admin）通过。 |
| 2026-07-01 20:05 CST | 实施商品服务通用 4 分区展示 | 已新增 `product-display-model.ts`，从现有 `Product + attributes` 派生“基础信息、选项与报价、详细信息、客户需提供信息”四个展示分区；商品服务详情页按四分区展示，并在字段旁保留可回复/待确认/不回复状态；手动添加页模板与表单文案同步改为四分区。 |
| 2026-07-01 20:05 CST | 验证商品服务 4 分区展示 | `npx tsc --noEmit`（admin）通过；`npx tsc -p tsconfig.json` 通过；`npx vite build`（admin）通过。 |
| 2026-07-01 20:25 CST | 优化商品服务手动添加模板与保存体验 | 已将“从中文文字解析”默认内容改为空白通用模板，不再预填具体行业资料；新增租户级商品服务模板能力，平台管理员可在当前租户下保存模板，租户账号可选择模板；平台管理员未选择租户时禁用保存并提示选择租户，避免保存到商品服务列表时租户上下文不明确。 |
| 2026-07-01 20:25 CST | 验证商品服务模板能力 | `npx tsc --noEmit`（admin）通过；`npx tsc -p tsconfig.json` 通过；`npx vite build`（admin）通过。 |
| 2026-07-01 21:58 CST | 拆分系统模板与商户商品服务列表权限 | 已新增 `product_manual_templates` 表与 schema；系统管理员保存 `system` 模板，所有账号可见；商户管理员保存 `account` 模板，仅创建者自己可见；系统管理员导航只显示“商品服务模板”，商户管理员导航显示“商品服务列表”；商户手动添加页可选择系统模板或我的模板，并保存个人模板。 |
| 2026-07-01 21:58 CST | 验证模板权限拆分 | 已运行 `npx tsc -p tsconfig.json`、`npx tsc --noEmit`（admin）、`npx tsx src/db/create-tables.ts`、`npx vite build`（admin）均通过，建表脚本已在本地创建 `product_manual_templates` 表。 |
| 2026-07-02 10:19 CST | 优化已有模板列表编辑 | 已将系统模板管理页“已有模板”改为每页 10 条分页列表，点击条目后展开内联编辑模板名称、类型和内容；新增模板更新 API，并限制平台管理员只能修改系统模板、租户管理员只能修改自己的模板。 |
| 2026-07-02 10:19 CST | 验证已有模板列表编辑 | `pnpm run build`（根目录后端 TypeScript）、`pnpm run typecheck`（admin）、`pnpm run build`（admin）均通过。 |
| 2026-07-02 10:33 CST | 修正手动添加中文解析 | 已确认“保存我的模板”只保存模板，不进入商品服务列表；补齐手动添加页解析逻辑，让“解决方案”和“选项与报价”下的明细进入补充可回复信息，避免保存商品服务记录时丢失业务资料。 |
| 2026-07-02 10:33 CST | 验证手动添加中文解析 | `pnpm run typecheck`（admin）、`pnpm run build`（admin）均通过。 |
| 2026-07-02 10:55 CST | 优化意图路由规则编辑 | 已将新增意图规则默认 Adapter 改为 `intento`，后端读取规则时跟随租户默认 Adapter 展示；意图规则编辑区改为分区表单，放大识别提示和客户示例输入框，提升批量录入可用性。 |
| 2026-07-02 10:55 CST | 验证意图路由规则编辑 | `pnpm run build`（根目录后端 TypeScript）、`pnpm run typecheck`（admin）、`pnpm run build`（admin）均通过。 |
| 2026-07-02 11:00 CST | 调整租户上下文与意图权限 | 商品服务模板列表在平台管理员切换租户后展示系统模板与该租户模板；租户管理员可进入意图页并维护自己租户的意图路由，后端按租户权限解析范围。 |
| 2026-07-02 11:00 CST | 验证租户上下文与意图权限 | `pnpm run build`（根目录后端 TypeScript）、`pnpm run typecheck`（admin）、`pnpm run build`（admin）均通过。 |
| 2026-07-02 11:08 CST | 修正租户上下文菜单 | 平台管理员选中租户后，左侧菜单、IconRail 和命令栏切换为租户侧导航；平台管理员在租户上下文中可进入商品服务列表、手动添加与导入等租户页面。 |
| 2026-07-02 11:08 CST | 验证租户上下文菜单 | `pnpm run typecheck`（admin）、`pnpm run build`（admin）、`pnpm run build`（根目录后端 TypeScript）均通过。 |
| 2026-07-02 11:15 CST | 优化列表行点击 | 商品服务、流程、租户、导入上传记录等列表支持点击整行进入详情；操作按钮和预览链接阻止事件冒泡，避免误触发行跳转。 |
| 2026-07-02 11:15 CST | 验证列表行点击 | `pnpm run typecheck`（admin）、`pnpm run build`（admin）、`pnpm run build`（根目录后端 TypeScript）均通过。 |
| 2026-07-02 11:22 CST | 修复无效租户上下文请求 | 租户上下文现在只向页面暴露已存在的租户 ID；localStorage 中残留的租户名称或无效值会被忽略并清理，避免请求携带 `tenantId=租户名称` 导致 400。 |
| 2026-07-02 11:22 CST | 验证无效租户上下文修复 | `pnpm run typecheck`（admin）、`pnpm run build`（admin）、`pnpm run build`（根目录后端 TypeScript）均通过。 |
| 2026-07-02 11:53 CST | 优化意图试运行短句匹配 | 后台意图试运行由单向包含改为标准化文本后的双向包含和公共短语匹配，避免“你们怎么收费”和“这个怎么收费”这类中文短句因前缀不同无法命中。 |
| 2026-07-02 11:53 CST | 验证意图试运行短句匹配 | `pnpm run build`（根目录后端 TypeScript）、`pnpm run typecheck`（admin）、`pnpm run build`（admin）均通过。 |
| 2026-07-11 12:40 CST | 实施 Human Conversation Policy Runtime 第一批增强 | 已新增 UserSignal Detector、ConversationRhythmState、SlotPolicy、价格谈判 negotiation 子状态和 pending handoff 双层 freeze；Signal 仅作为策略输入，不授权 Tool 或商业结论；SlotPolicy 仅调整缺槽位追问，不绕过 Flow/FSM。 |
| 2026-07-11 12:40 CST | 补充 Human Conversation Policy 行为测试 | 新增 Signal 检测测试，补充 pending handoff 普通问题放行/商业冻结、槽位回避停止机械追问、谈判实体写入和 handoff freeze 状态断言。 |
| 2026-07-11 12:41 CST | 验证 Human Conversation Policy 增强 | `npm run build` 通过；`npm run test:run` 通过，21 个测试文件、193 个测试全部通过；`git diff --check` 通过。 |
| 2026-07-11 13:11 CST | 继续实施 Human Conversation Policy Runtime 后续增强 | 已抽离 `SafetyRenderer` 与 `HumanStyleRenderer`，商业 Tool 回复改由 SafetyRenderer 生成安全计划；新增 `SkillLifecycle` 基础类型并接入 empathy cooldown/lifecycle 状态；扩展 `PolicyDecision` 可选 `responseStrategy/statePatch/safetyConstraints`。 |
| 2026-07-11 13:11 CST | 新增 Conversation Skill manifest | 已新增 `polite-slot-filling`、`smalltalk-redirect`、`emotion-recovery`、`conversation-rhythm`、`intent-switching` 五个 Skill manifest，并扩展 Skill schema 的可选 lifecycle 字段；Supporting Skill 继续禁止 Tool 权限。 |
| 2026-07-11 13:12 CST | 验证后续增强 | `npm run build` 通过；`npm run test:run` 通过，22 个测试文件、196 个测试全部通过；`git diff --check` 通过。 |
| 2026-07-11 13:20 CST | 补齐价格协商与 Skill 生命周期行为闭环 | 已扩展价格协商细粒度 action：`acknowledge_price_concern`、`ask_budget`、`ask_quantity`、`ask_competitor_context`、`explain_value`；竞品价只询问上下文不跟价，高购买意向才触发核价 Flow；price/trust lifecycle 支持 active/suspended/exited 状态写入。 |
| 2026-07-11 13:21 CST | 补充 Human Conversation Policy 关键行为测试 | 新增竞品不跟价、明确购买意向核价、连续砍价 firm hold、用户“算了”退出价格 lifecycle、信任问题打断价格 Skill 并暂停等测试。 |
| 2026-07-11 13:21 CST | 验证价格协商与生命周期补齐 | `npm run build` 通过；`npm run test:run` 通过，22 个测试文件、201 个测试全部通过；`git diff --check` 通过。 |
| 2026-07-11 13:24 CST | 完成新增 Skill runtime 行为整合 | 测试 runtime 已加载 Conversation Skills；active Flow 中信任旁路问题可由 Trust Skill 回复后通过 `resume_flow` 恢复原 Flow；polite-slot-filling 只通过 SlotPolicy 调整追问，不抢占 active Flow；smalltalk 不抢占已发布 greeting Flow。 |
| 2026-07-11 13:25 CST | 补充端到端恢复与节奏测试 | 新增信任旁路问题回答后恢复退货 Flow、用户不耐烦时停止追问且不输出问题的端到端测试。 |
| 2026-07-11 13:25 CST | 验证新增 Skill runtime 整合 | `npm run build` 通过；`npm run test:run` 通过，22 个测试文件、203 个测试全部通过；`git diff --check` 通过。 |
| 2026-07-11 13:30 CST | 收敛 ConversationPolicyDecision 状态补丁与回复渲染 | `SkillRuntime` 已输出 `statePatch`，`StateTracker.applyPolicyDecision` 集中应用 paused slot、ignored slot 和 pending handoff 补丁；非商业 Skill 确定性回复通过 `SafetyRenderer.planPolicyReply` 与 `HumanStyleRenderer` 校验后返回。 |
| 2026-07-11 13:31 CST | 补充 statePatch 与策略渲染测试 | 新增 active slot pause statePatch 应用断言，以及 policy reply safe plan 生成测试。 |
| 2026-07-11 13:31 CST | 验证策略补丁与渲染收敛 | `npm run build` 通过；`npm run test:run` 通过，22 个测试文件、205 个测试全部通过；`git diff --check` 通过。 |
| 2026-07-02 11:58 CST | 补强意图试运行关键词匹配 | 后台意图试运行新增上门、收费、服务范围、病虫防治等中文关键词组匹配，覆盖“昆山可以上门么”和“能上门吗/可以上门吗”这类地区加服务范围问法。 |
| 2026-07-02 11:58 CST | 验证意图试运行关键词匹配 | `pnpm run build`（根目录后端 TypeScript）、`pnpm run typecheck`（admin）、`pnpm run build`（admin）均通过。 |
| 2026-07-02 13:33 CST | 新增一键生成服务 Flow | 流程列表新增“一键生成服务 Flow”按钮，按当前租户创建 `service_inquiry` 与 `service_request` 两个推荐草稿；已存在的同名 Flow 会跳过，避免覆盖用户配置。 |
| 2026-07-02 13:33 CST | 验证一键生成服务 Flow | `pnpm run typecheck`（admin）、`pnpm run build`（admin）、`pnpm run build`（根目录后端 TypeScript）均通过。 |
| 2026-07-02 13:36 CST | 删除意图联动停止 Flow | 保存意图路由时会对比删除的意图代码，并自动取消发布当前租户下 `definition.intent` 对应的已发布 Flow；Flow 内容保留为草稿，避免删除意图后仍可运行旧流程。 |
| 2026-07-02 13:36 CST | 验证删除意图联动停止 Flow | `pnpm run build`（根目录后端 TypeScript）、`pnpm run typecheck`（admin）、`pnpm run build`（admin）均通过。 |
| 2026-07-02 13:41 CST | 调整流程与工具权限 | 平台管理员未选租户时不再显示/进入流程；新增 `global_tool_definitions` 表，工具列表返回内置、全局、租户三类 Tool；平台未选租户登记全局 Tool，选中租户或租户管理员登记租户 Tool；工具行可点击查看，非内置 Tool 可编辑说明与 Input Schema。 |
| 2026-07-02 13:41 CST | 验证流程与工具权限 | `pnpm run build`（根目录后端 TypeScript）、`pnpm run typecheck`（admin）、`pnpm run build`（admin）、`pnpm run db:init` 均通过；建表脚本已创建或确认 `global_tool_definitions` 等表存在。 |
| 2026-07-02 14:37 CST | 明确工具三类展示 | 工具页新增内置、全局、租户三类统计卡片，即使某类当前为空也显示 0，避免只在列表行里显示类型导致看不出三类结构。 |
| 2026-07-02 14:37 CST | 验证工具三类展示 | `pnpm run typecheck`（admin）、`pnpm run build`（admin）、`pnpm run build`（根目录后端 TypeScript）均通过。 |
| 2026-07-02 14:46 CST | 补全工具内容与关闭体验 | 工具列表的内置工具补充可读 Input Schema，并加入商品服务相关内置工具；工具详情弹窗普通关闭不再刷新列表，仅新增或保存成功后刷新。 |
| 2026-07-02 14:46 CST | 验证工具内容与关闭体验 | `pnpm run build`（根目录后端 TypeScript）、`pnpm run typecheck`（admin）、`pnpm run build`（admin）均通过。 |
| 2026-07-02 14:52 CST | 优化工具 Schema 填写提示 | 已确认其他列表没有“关闭详情弹窗即刷新”的同类问题；工具登记弹窗默认 Input Schema 从空对象改为可编辑模板，并补充字段用途说明。 |
| 2026-07-02 14:52 CST | 验证工具 Schema 填写提示 | `pnpm run typecheck`（admin）、`pnpm run build`（admin）、`pnpm run build`（根目录后端 TypeScript）均通过。 |
| 2026-07-02 15:18 CST | 收敛工具管理为租户 Tool | 工具菜单改为仅租户上下文可见；后台工具 API 要求租户范围，只返回、创建和编辑当前租户 Tool；前端移除内置/全局/租户三类展示，说明系统内置能力仍可在 Flow 中使用但不在工具页管理。 |
| 2026-07-02 15:18 CST | 验证租户 Tool 收敛 | `pnpm run build`（根目录后端 TypeScript）、`pnpm run typecheck`（admin）、`pnpm run build`（admin）均通过。 |
| 2026-07-02 15:57 CST | 收敛意图与业务上下文入口 | 业务上下文和意图改为仅租户上下文可见；平台管理员全局视角不再显示或进入，选择租户后仍可代管配置。 |
| 2026-07-02 15:57 CST | 验证意图与业务上下文入口 | `pnpm run typecheck`（admin）、`pnpm run build`（根目录后端 TypeScript）、`pnpm run build`（admin）均通过。 |
| 2026-07-02 16:10 CST | 清空知识检索默认表单 | Knowledge Provider 未配置时不再预填 `default`、`topK=3`、`timeout=10000` 或 `{}`；表单以空白展示，保存时再校验 Endpoint、Top K、Timeout 和 Extra JSON。 |
| 2026-07-02 16:10 CST | 验证知识检索默认表单 | `pnpm run typecheck`（admin）、`pnpm run build`（根目录后端 TypeScript）、`pnpm run build`（admin）均通过。 |
| 2026-07-02 17:16 CST | 实施租户测试、默认问候与通用称呼 | 已新增租户侧“测试”菜单与页面；Admin API 新增 `tenant-test` 试聊、话术设置和测试会话列表；测试消息使用 `admin-test` 渠道与 `metadata.isTest=true`；普通会话列表默认过滤测试会话；租户话术保存会同步发布 `greeting` Flow；Runtime 统一处理身份问题、首轮问姓追加和姓氏 slot 写入。 |
| 2026-07-02 17:17 CST | 验证租户测试与称呼改造 | `pnpm run build`、`pnpm run test:run`、`pnpm --filter convo-admin typecheck`、`pnpm --filter convo-admin build`、`git diff --check` 均通过。 |
| 2026-07-02 17:44 CST | 修正租户测试兜底回复业务上下文 | 已确认“是否上门服务”类测试在未命中 Flow 时进入 `CustomerChat` 兜底，历史逻辑只传客服人设、不传租户业务资料，导致 LLM 可能臆测“只卖设备、无上门服务”；现已将租户 `businessContext` 注入兜底客服 prompt，并约束服务范围、城市、收费和预约必须依据商户资料，资料不足时追问而非编造。 |
| 2026-07-02 17:44 CST | 验证兜底回复业务上下文 | `pnpm run build`、`pnpm vitest run test/agent-runtime.test.ts`、`pnpm run test:run`、`git diff --check` 均通过；全量测试 17 个文件、102 个用例通过。 |
| 2026-07-02 17:51 CST | 修正意图路由未发布导致 Flow 不命中 | 已定位“汪总/杀虫服务”租户的 `service_inquiry`、`service_request` Flow 均为已发布，但对应意图版本只有 `draft`；运行时只读取 `tenant_intent_versions.status=published`，而后台意图页读取最新版本导致页面看似有规则、实际运行不命中。现已将保存意图路由改为直接写入 `published` 并设置 `publishedAt`，同时把本地该租户最新意图版本 v2 标记为 published。 |
| 2026-07-02 17:51 CST | 验证意图路由发布修复 | 已确认本地“杀虫服务”租户 published intent v2 包含 `service_inquiry` 与 `service_request`，已发布 Flow 包含 `service_inquiry` 与 `service_request`；`pnpm run build`、`pnpm run test:run`、`git diff --check` 均通过。 |
| 2026-07-02 18:08 CST | 展示测试会话对话内容 | 已确认测试消息和回复分别以 `message_received`、`reply_sent` 事件保存；测试页当前试聊改为累积展示多轮问答，“最近测试记录”支持点击查看历史问答内容；会话事件写入时同步刷新 `conversations.updatedAt`，避免同一测试会话继续聊但列表时间不更新。 |
| 2026-07-02 18:08 CST | 验证测试会话内容展示 | `pnpm run build`、`pnpm run typecheck`（admin）、`pnpm run build`（admin）、`pnpm run test:run`、`git diff --check` 均通过；全量测试 17 个文件、102 个用例通过。 |
| 2026-07-02 18:23 CST | 修正服务试聊重复追问 | 已定位重复问贵姓、重复问地址和服务需求丢失的根因：`免贵姓孟，灭鼠...` 未能从长句中提取姓氏，问姓追加没有“一次性”标记，服务 Flow 缺少中文 slot 兜底提取且只提取缺失 slot。现已支持长句姓氏提取、问姓只追加一次、服务需求/地址/场所/面积/上门时间/联系方式中文规则提取，并允许活跃 Flow 从当前消息更新已填服务需求。 |
| 2026-07-02 18:23 CST | 验证服务试聊状态保持 | 新增服务会话回归测试，覆盖“很多老鼠可否上门”直接进入地址收集、“免贵姓孟，灭鼠、灭蟑螂”保存姓名和追加服务需求、“全通金融谷3楼 310/公司/30平方米”后不再重复追问地址；`pnpm vitest run test/runtime-service.test.ts`、`pnpm run build`、`pnpm run test:run`、`git diff --check` 均通过，全量测试 17 个文件、103 个用例通过。 |
| 2026-07-02 18:50 CST | 增强服务 Flow 跨轮上下文继承 | 已实现会话级服务上下文提取，所有消息都会尝试保存 `service_need`、`service_address`、`place_type`、`area_size`、`expected_visit_time`、`contact_info`；新 Flow 启动时继承 `session.slots` 中同名字段，活跃 Flow 当前 slot 命中时不再被短答意图打断；地址中的“小区/厨房/家里/公寓”可推断住宅，当前正在问面积时可将纯数字识别为平方米。 |
| 2026-07-02 18:50 CST | 验证服务 Flow 跨轮上下文继承 | 新增回归测试覆盖“家里厨房很多蟑螂可否上门”先进入咨询、“预约”继承灭蟑螂和住宅进入地址收集、“浦东新区高桥小区301”跳过场所追问、“60”识别为 60 平方米、完成后“价格多少”沿用灭蟑螂上下文；`pnpm vitest run test/runtime-service.test.ts`、`pnpm run build`、`pnpm run test:run`、`git diff --check` 均通过，全量测试 17 个文件、104 个用例通过。 |
| 2026-07-02 19:13 CST | 通用化商品服务中文模板解析 | 已将手动添加页“解析到表单”从固定字段解析扩展为通用分区解析：基础字段仍进入类型/分类/名称/规格/报价方式/预约状态，客户需提供信息进入收集字段，解决方案、报价规则、耗材规则、详细信息、客服话术等结构化内容统一保留为可回复事实，支持“灭蟑螂 - 耗材名称/用量规则/单价/材料费计算”等嵌套信息。 |
| 2026-07-02 19:13 CST | 验证商品服务中文模板解析 | `pnpm run typecheck`（admin）、`pnpm run build`（admin）、`pnpm run build`（根目录后端 TypeScript）、`git diff --check` 均通过。 |
| 2026-07-02 19:21 CST | 新增服务材料费计算 Tool | 已在商品服务 Tool 中新增 `calculateServiceQuote`，从当前租户商品服务的 approved facts 读取“服务项目 - 耗材名称/用量规则/单价”等报价规则，结合会话 slot 或入参中的 `service_need` 与 `area_size` 确定性计算耗材数量和材料费，并返回不含人工费、上门费、加急费的客服回复。 |
| 2026-07-02 19:21 CST | 验证服务材料费计算 Tool | 新增 Tool 回归测试，覆盖 `灭蟑螂`、`104平方米`、`灭蟑胶囊每平方米2个`、`200元/个` 计算出 208 个和 41600 元材料费；`pnpm vitest run test/tool-execution.test.ts`、`pnpm run build`、`pnpm run test:run`、`git diff --check` 均通过，全量测试 17 个文件、105 个用例通过。 |
| 2026-07-02 19:45 CST | 移除内置服务报价计算 Tool | 按需求暂时移除 `calculateServiceQuote` 内置商品服务 Tool 及对应回归测试，避免在系统内置 Tool 列表和 Flow 可用能力中暴露未最终定型的报价计算能力；后续报价计算建议走 HTTP 插件方案。 |
| 2026-07-02 19:45 CST | 验证移除内置报价 Tool | `pnpm run build`、`pnpm run test:run`、`git diff --check` 均通过；全量测试 17 个文件、104 个用例通过。 |
| 2026-07-03 10:48 CST | 规范化本地租户 ID 并登记报价 Tool 配置 | 已将本地租户列表改为 `tenant-1`、`tenant-2`、`tenant-3`，同步主要 `tenant_id` 关联字段；`tenant-3` 新增租户 Tool `calculateServicePrice`，其 `input_schema.runtime` 保存 HTTP POST 到 `http://127.0.0.1:5087/{tenantId}/calc` 的配置。 |
| 2026-07-03 10:49 CST | 调整渠道导航权限并验证 | 已将后台 `channels` 导航限制为 `tenant_admin` 可见；已撤销误加的内置报价 Tool 代码，保留租户 Tool 配置；`pnpm vitest run test/tool-execution.test.ts`、`pnpm run build`、`pnpm --filter convo-admin typecheck`、`pnpm --filter convo-admin build` 均通过。 |
| 2026-07-03 11:05 CST | 接入通用 HTTP Tool 执行器并移除示例 Tool | 已新增租户 Tool Store 与 HTTP Tool 执行器，运行时内置 Tool 未命中时会读取当前租户 `tenant_tool_definitions.input_schema.runtime` 并执行 HTTP 请求；已移除 `queryShipping`、`createTicket`、`createReturnRequest`、`createSupportTicket`、`createBulkOrderRequest`、`createOrder`、`createTestQuota` 等示例返回工具。 |
| 2026-07-03 11:05 CST | 验证 HTTP Tool 与示例 Tool 清理 | `pnpm vitest run test/tool-execution.test.ts`、`pnpm run build`、`pnpm run test:run`、`pnpm --filter convo-admin typecheck`、`pnpm --filter convo-admin build`、`git diff --check` 均通过；全量测试 17 个文件、105 个用例通过。 |
| 2026-07-03 11:11 CST | 为 `tenant-3` 添加价格计算 Flow | 已新增并发布 `service_price_inquiry` Flow，状态 `calculate_price` 调用租户 HTTP Tool `calculateServicePrice`，入参为 `type=area_unit_price`、`base=$slots.area_size`、`unitPrice=3`；同时发布意图版本 v3，将价格/收费/报价类问法路由到 `service_price_inquiry`。 |
| 2026-07-03 11:21 CST | 优化 `tenant-3` 价格 Flow 首轮体验 | 已将 `service_price_inquiry` 发布 v2，首个槽位从 `service_need` 改为 `area_size`，避免“200平米除蟑螂多少钱”仍追问服务类型；价格类问题不再自动追加“顺便问下老板贵姓”。 |
| 2026-07-03 11:21 CST | 验证价格 Flow 首轮优化 | `pnpm run build`、`pnpm vitest run test/runtime-service.test.ts test/tool-execution.test.ts` 通过；本地槽位提取确认 `200平米除蟑螂多少钱` 可提取 `service_need=灭蟑螂` 与 `area_size=200平方米`。 |
| 2026-07-03 11:27 CST | 修复 HTTP Tool 无 `reply` 时重复追问 | 已定位 `calculateServicePrice` 实际调用成功并返回 `amount=600`，但 Worker 未返回 `reply`，运行时无法生成客户回复并重新拉起价格 Flow；现已在 HTTP Tool 执行器中对 `amount/total/price` 自动生成价格回复兜底。 |
| 2026-07-03 11:27 CST | 验证 HTTP Tool 回复兜底 | 新增回归测试覆盖 HTTP Tool 只返回 `amount` 不返回 `reply` 的情况；`pnpm run build`、`pnpm vitest run test/tool-execution.test.ts test/runtime-service.test.ts`、`git diff --check` 均通过。 |
| 2026-07-03 11:46 CST | 优化价格后续、议价和问候 Flow | 已将 HTTP Tool 金额兜底回复改为说明统一价格并主动引导预约地址；发布 `tenant-3` 的 `service_price_inquiry` v3，报价后继续收集地址、场所、期望时间和联系方式；新增 `service_discount_inquiry` Flow 和意图，回复平台统一价并引导留联系方式给商务；发布 `greeting` v4，改为服务范围介绍和需求引导。 |
| 2026-07-03 11:47 CST | 验证议价与价格后续调整 | 已确认 `tenant-3` 最新 published Flow 包含 `service_price_inquiry` v3、`service_discount_inquiry` v1、`greeting` v4，最新意图 v4 包含 `service_discount_inquiry`；`pnpm run build`、`pnpm vitest run test/tool-execution.test.ts test/runtime-service.test.ts`、`pnpm --filter convo-admin typecheck`、`git diff --check` 均通过。 |
| 2026-07-03 11:58 CST | 修复问候与质保咨询体验 | 已发布 `tenant-3` 的 `greeting` v5 和 `service_guarantee_inquiry` v1，并发布意图 v5，补回 `greeting` 意图和新增质保/保修/售后意图；规则识别器新增服务质保、议价、价格、预约和服务咨询兜底；问候、价格、议价和普通服务信息咨询不再自动追加“贵姓”。 |
| 2026-07-03 11:58 CST | 修复预约流程被咨询意图打断 | 已调整 AgentRuntime：`service_request` 活跃流程中，客户补充服务需求等槽位时即使识别为 `service_inquiry` 也不打断预约流程；`pnpm run build`、`pnpm vitest run test/intent-routing.test.ts test/runtime-service.test.ts test/agent-runtime.test.ts`、`pnpm --filter convo-admin typecheck`、`git diff --check` 均通过。 |
| 2026-07-03 13:41 CST | 收敛通用运行时代码，移除行业硬编码 | 已将 `RuleBasedIntentRecognitionAdapter` 改为基于租户已发布 intent definitions 的 `keywords/examples/name/description` 数据驱动匹配，`StoreBackedTenantRuntimeConfigResolver` 在规则降级时传入完整租户 intents；移除规则识别器中的除虫、质保、议价、价格、物流、商品等硬编码词。 |
| 2026-07-03 13:42 CST | 关闭问姓流程并通用化 active Flow 保持策略 | 已将 `DefaultAgentRuntime` 的 `service_request/service_inquiry` 特判替换为“本轮只要填入任意 Flow slot 就保留当前 Flow”；`RuntimeService` 强制关闭自动问姓/称呼流程，不再受旧租户设置影响。`pnpm run build`、`pnpm run test:run`、`pnpm vitest run test/runtime-service.test.ts test/intent-routing.test.ts test/agent-runtime.test.ts`、`pnpm --filter convo-admin typecheck`、`pnpm --filter convo-admin build`、`git diff --check` 均通过。 |
| 2026-07-03 13:49 CST | 删除问姓跳过逻辑中的业务词判断 | 已移除 `RuntimeService` 中不通用的 `isServiceInfoInquiry`、`isPriceInquiry` 和 `isGreeting` 判断；当前问姓流程整体关闭，后续如需恢复应走租户配置而非硬编码业务词。`pnpm run build`、`pnpm vitest run test/runtime-service.test.ts`、`git diff --check` 均通过。 |
| 2026-07-03 13:58 CST | 调整测试页会话历史分页与删除 | 已将测试记录内容改为默认显示最新 5 轮，并支持每次继续加载 5 轮；新增仅允许删除 `admin-test` 测试记录的后端接口与前端删除按钮。 |
| 2026-07-03 13:59 CST | 验证测试页调整 | `npm run build` 与 `npm run build`（admin 子项目）均通过。 |
| 2026-07-03 16:11 CST | 更新除虫网默认问候语 | 已将 `tenant-3` 的 `tenants.settings.greetingReply` 更新为新文案，并新增发布 `tenant_flow_versions` 中 `greeting` v6，运行时会读取最新已发布版本。 |
| 2026-07-03 16:11 CST | 验证除虫网问候语 | 已查询确认 `tenant-3 / 汪总` 的租户设置和最新 `greeting` Flow v6 均为“您好，除虫网为您服务。除虫网专门为客户提供上门 灭蟑螂、灭鼠、灭蚊、灭蝇白蚁防治等服务，请问有什么可以帮您的？”。 |
| 2026-07-03 16:57 CST | 实施多候选意图编排 | 已扩展规则意图识别返回 `candidates`，Agent 仍只启动一个主 Flow，但会把其它已绑定 Flow 的候选作为 `secondaryIntents` 传给运行时；价格主 Flow 同时命中上门服务意图时，首轮回复会先回应“可以上门处理”。 |
| 2026-07-03 16:57 CST | 验证复合服务问法 | 新增复合问法回归测试覆盖“我家有很多蟑螂...可以上门...怎么收费”，确认进入 `service_price_inquiry` 且回复包含上门承接；同时补齐“我家/家中/家里面”住宅槽位识别。`pnpm run build`、`pnpm vitest run test/intent-routing.test.ts test/runtime-service.test.ts`、`pnpm run test:run`、`git diff --check` 均通过。 |
| 2026-07-03 17:11 CST | 修复 Intento 复合问法路径 | 已让 `IntentoAdapter` 使用规则候选作为本地补偿：当 LLM 返回泛化 `service_inquiry`，但规则高置信命中更具体的价格/优惠/质保意图时，主 intent 会提升到更具体意图；同时 `start_flow` 支持保留并使用 Intento `reply_hint` 覆盖生硬 Flow 模板。 |
| 2026-07-03 17:11 CST | 验证 Intento reply_hint 生效 | 新增 mock Intento 回归测试覆盖服务端日志场景，确认 LLM 返回 `service_inquiry + reply_hint` 时运行时进入 `service_price_inquiry` 并输出自然话术。`pnpm run build`、`pnpm vitest run test/intent-routing.test.ts test/runtime-service.test.ts`、`pnpm run test:run`、`git diff --check` 均通过；全量 17 个测试文件、110 个用例通过。 |
| 2026-07-03 18:55 CST | 修复 active Flow 中 reply_hint 丢失 | 已调整 `DefaultAgentRuntime` active Flow 决策：当当前 Flow 正在等待槽位、Intento 识别到不同 intent 且提供 `reply_hint` 时，优先返回 `reply_hint` 并保持当前 Flow，不再立即中断到新 Flow。 |
| 2026-07-03 18:55 CST | 验证昆山服务范围追问 | 新增回归测试覆盖报价 Flow 等地址时客户问“昆山可以上门么”，确认前端输出 Intento `reply_hint`，并保持 `service_price_inquiry.ask_address` 状态和历史 `service_need=灭蟑螂`。`pnpm run build`、`pnpm vitest run test/runtime-service.test.ts test/agent-runtime.test.ts`、`pnpm run test:run`、`git diff --check` 均通过；全量 17 个测试文件、111 个用例通过。 |
| 2026-07-04 01:04 CST | 补齐 interrupt_flow replyHint | 已为 `interrupt_flow` 决策增加 `replyHint`，`DefaultAgentRuntime` 在真实中断场景传递 Intento `replyHint`，`RuntimeService.interruptFlow` 先正常中断并推进目标 Flow，再用 `replyHint` 覆盖目标 Flow 模板回复。 |
| 2026-07-04 01:04 CST | 验证中断回复覆盖 | 新增 Agent 决策层和 Runtime 执行层回归测试，确认 `interrupt_flow.replyHint` 不丢失且目标 Flow 状态、flowStack 正常。`pnpm run build`、`pnpm vitest run test/agent-runtime.test.ts test/runtime-service.test.ts test/interrupt-resume.test.ts`、`pnpm run test:run`、`git diff --check` 均通过；全量 17 个测试文件、113 个用例通过。 |
| 2026-07-06 11:14 CST | 梳理并调整 Libredesk 渠道设置界面 | 已确认后端配置分为入站 `webhookSecret` 验签和出站 `apiBaseUrl + apiKey + apiSecret` 发送凭证；前端 Channels 页面改为“给 Libredesk 的回调入口”和“本系统发送消息到 Libredesk”两段展示，并明确密钥不作为 URL 参数传输。 |
| 2026-07-06 12:14 CST | 新增飞书渠道 MVP | 已新增 `feishu` 渠道类型、`FeishuAdapter`、飞书 URL challenge 响应、tenant_access_token 缓存、文本消息收发、后台 Channels 保存契约和飞书配置表单；当前支持自建应用机器人未加密事件与文本消息，暂不支持事件加密、卡片、图片和文件。 |
| 2026-07-06 12:14 CST | 验证飞书渠道 MVP | `pnpm run build`、`pnpm --filter convo-admin typecheck`、`pnpm vitest run test/channel-adapter.test.ts test/channel-webhook.test.ts test/channel-admin.test.ts`、`pnpm run test:run`、`pnpm --filter convo-admin build`、`git diff --check` 均通过；全量测试 17 个文件、121 个用例通过。 |
| 2026-07-06 13:31 CST | 新增企业微信客服渠道 MVP | 已新增 `WecomKfAdapter`，支持企业微信客服 GET URL 校验、XML raw body、SHA1 签名校验、AES-CBC 解密、`kf/sync_msg` 拉取文本消息、`kf/send_msg` 文本回复、access_token 缓存、后台 Channels 保存契约和企业微信客服配置表单。 |
| 2026-07-06 13:31 CST | 验证企业微信客服渠道 MVP | `pnpm run build`、`pnpm run test:run`、`pnpm --filter convo-admin typecheck`、`pnpm --filter convo-admin build` 均通过；全量测试 17 个文件、126 个用例通过。 |
| 2026-07-06 13:36 CST | 调整 Channels 页面为可选渠道配置 | 已将左侧“渠道能力”从静态展示改为可点击选择；右侧按当前选中渠道只显示一个配置表单，默认选择第一个可配置渠道，禁用渠道不可点击。 |
| 2026-07-06 13:36 CST | 验证 Channels 渠道选择交互 | `pnpm --filter convo-admin typecheck` 与 `pnpm --filter convo-admin build` 均通过。 |
| 2026-07-07 12:40 CST | 新增 OmniPulse 渠道并增强密钥生成 | 已新增 `omnipulse` 渠道类型、`OmnipulseAdapter`、固定回调入口 `/api/channels/omnipulse/{tenantId}/webhook`、HMAC SHA256 验签、`message.incoming` 标准化、Bearer 出站发送、后台 OmniPulse 配置表单，并为 Libredesk/OmniPulse webhook secret 添加前端点击生成功能。 |
| 2026-07-07 12:47 CST | 验证 OmniPulse 渠道接入 | `pnpm run build`、`pnpm vitest run test/channel-adapter.test.ts test/channel-webhook.test.ts test/channel-admin.test.ts`、`pnpm --filter convo-admin typecheck`、`pnpm --filter convo-admin build`、`pnpm run test:run`、`git diff --check` 均通过；全量测试 18 个文件、139 个用例通过。 |
| 2026-07-07 13:30 CST | 优化渠道密钥生成与复制交互 | 已将 Libredesk/OmniPulse webhook secret 输入区统一为密钥操作组件，增加复制按钮和复制成功反馈；桌面端使用输入框加按钮组，窄屏下按钮自动换行，避免生成与复制按钮挤压输入框。 |
| 2026-07-07 13:31 CST | 验证渠道密钥复制交互 | `pnpm --filter convo-admin typecheck`、`pnpm --filter convo-admin build`、`git diff --check` 均通过。 |
| 2026-07-07 13:38 CST | 调整渠道密钥复制规则 | Webhook Secret 复制按钮改为只要输入框有值就可点击，不再因脱敏值包含 `****` 禁用；适用于已保存脱敏值、手动输入值和新生成值。 |
| 2026-07-07 13:39 CST | 验证渠道密钥复制规则 | `pnpm --filter convo-admin typecheck`、`pnpm --filter convo-admin build`、`git diff --check` 均通过。 |
| 2026-07-07 13:40 CST | 修复渠道密钥复制兼容性 | Webhook Secret 复制逻辑增加 Clipboard API 失败后的隐藏 textarea 降级方案，解决非 HTTPS、权限限制或浏览器策略导致点击复制无内容的问题；已保存密钥仍只返回脱敏值，不在前端暴露原文。 |
| 2026-07-07 13:41 CST | 验证渠道密钥复制兼容性 | `pnpm --filter convo-admin typecheck`、`pnpm --filter convo-admin build`、`git diff --check` 均通过。 |
| 2026-07-07 13:45 CST | 增加已保存渠道密钥二次验证复制 | 新增 `POST /api/admin/channels/:channel/secret`，当前管理员会话有效且原始密码校验通过后才返回指定 secret；前端在复制脱敏 Webhook Secret 时弹出密码框，校验通过后直接复制原始值，不在页面明文展示。 |
| 2026-07-07 13:46 CST | 验证已保存渠道密钥二次验证复制 | `pnpm run build`、`pnpm --filter convo-admin typecheck`、`pnpm vitest run test/channel-admin.test.ts`、`pnpm --filter convo-admin build`、`git diff --check` 均通过。 |
| 2026-07-07 21:00 CST | 修复测试页 session id 生成兼容性 | `TenantTestPage` 不再硬依赖 `crypto.randomUUID()`，当前浏览器不支持时降级为 `crypto.getRandomValues()` 生成 UUID，再不支持时使用时间戳和随机字符串，避免非安全上下文或旧浏览器下页面初始化崩溃。 |
| 2026-07-07 21:01 CST | 验证测试页 session id 兼容性修复 | `pnpm --filter convo-admin typecheck`、`pnpm --filter convo-admin build`、`git diff --check` 均通过。 |
| 2026-07-07 23:13 CST | 放宽 OmniPulse 入站消息解析 | 根据 webhook 日志确认验签成功但 `accepted: 0`，说明标准化 schema 未匹配实际投递；已支持 `message_id/session_id` 数字或字符串、文本字段 `text/content/body`、`sender_id` 缺失用 `chat_id` 兜底，并增加 normalize 跳过原因日志。 |
| 2026-07-07 23:14 CST | 验证 OmniPulse 入站解析修复 | `pnpm run build`、`pnpm vitest run test/channel-adapter.test.ts`、`git diff --check` 均通过。 |
| 2026-07-07 14:43 CST | 新增 Docker 打包基础配置 | 已新增 `.dockerignore`、多阶段 `Dockerfile`、`docker-compose.yml`、`docker/nginx/admin.conf` 和 `tsconfig.build.json`；采用 API、Admin Nginx、PostgreSQL、Redis 分服务编排，不改业务运行逻辑。 |
| 2026-07-07 15:29 CST | 验证 Docker 打包配置 | `pnpm run build:server`、`pnpm --filter convo-admin build`、`docker build --target api-runtime/admin-static/init-runtime`、API 镜像文件冒烟、Nginx 配置检查、`pnpm run test:run`、`git diff --check` 均通过；当前环境缺少 `docker compose`/`podman-compose` 插件，未能执行 Compose 启动验证。 |
| 2026-07-07 16:55 CST | 迁移 Podman 容器存储目录 | 已确认当前 `docker` 为 Podman 兼容层，将 `graphroot` 从 `/var/lib/containers/storage` 迁移到 `/home/containers/storage`；已备份 `/etc/containers/storage.conf` 和新目录 `db.sql`，镜像列表与容器运行冒烟验证通过，旧目录暂未删除。 |
| 2026-07-07 17:22 CST | 删除旧 Podman 存储目录 | 已卸载 `/var/lib/containers/storage` 下残留 overlay 挂载点并删除旧目录；`podman info`、`podman images`、`podman run --rm localhost/convo-admin:local nginx -t` 均通过，根分区可用空间恢复到约 20G。 |
| 2026-07-08 00:30 CST | 新增远程部署 Compose 配置 | 已新增 `docker-compose.remote.yml` 和 `.env.remote.example`，用于远程已有 PostgreSQL/Redis 的部署场景；远程只运行 API、Admin、db-init 和 admin-seed，不再创建数据库与 Redis 容器。 |
| 2026-07-08 23:02 CST | 修复远程 Compose 外部网络接入 | 已为 `docker-compose.remote.yml` 增加 `CONVO_NETWORK` 外部网络配置，默认接入 `docker_default`，使 API/Admin/init 容器可解析远程已有 Redis 服务名 `redis`，同时保留 Admin Nginx 到 `api:3000` 的服务名访问。 |
| 2026-07-09 16:55 CST | 实施 Runtime 状态、策略与工具治理第一段 | 已新增 `StateTracker`、`ToolPolicy` 和 `ConversationAction`，Runtime 改为先更新状态再决策；补齐 `collectCustomerLastName` 设置读取、`state_updated`、`policy_decided`、`tool_denied`、`tool_failed` 事件；工具审批通过后才记录 `tool_called`，工具异常和失败结果统一安全降级。 |
| 2026-07-09 16:55 CST | 验证 Runtime 治理第一段 | `npm run build`、`npm run test:run`、`npm run test:run -- test/runtime-service.test.ts test/tool-execution.test.ts test/agent-runtime.test.ts` 均通过；全量测试 18 个文件、144 个用例通过。 |
| 2026-07-09 17:03 CST | 修复 Runtime 治理 QA 发现项 | 已将管理端话术设置缺省 `collectCustomerLastName` 改为 `false` 并补测试；工具失败结果不再执行 output mapping；工具拒绝或失败后结束当前 Flow，避免下一轮重复触发同一坏工具。 |
| 2026-07-09 17:03 CST | 验证 Runtime 治理 QA 修复 | `npm run build`、`npm run test:run -- test/runtime-service.test.ts test/tool-execution.test.ts test/agent-runtime.test.ts test/admin-auth.test.ts`、`npm run test:run` 均通过；全量测试 18 个文件、145 个用例通过。 |
| 2026-07-09 17:04 CST | 独立 QA 复核 Runtime 治理修复 | 针对管理端默认值、失败工具 output mapping、失败后重复触发三个问题复核，确认均已关闭。 |
| 2026-07-10 20:23 CST | 接入 Conversation Skills 运行时 | 新增 `conversation-skills/*.yaml`、Skill Schema/Loader/Registry/Runtime、`PolicyDecision` 和服务端 `policyState`；价格协商、共情与信任建立只参与未命中确定性 Flow 的自由售前对话，策略事件区分实际与声明工具范围。 |
| 2026-07-10 20:23 CST | 收紧 Skill 状态与事实边界 | 外部消息 metadata 改为白名单写入 Session；议价次数仅保存在服务端状态；信任 Skill 要求带来源和审核时间的 approved evidence；每个允许 Action 必须配置确定性回复，多 Skill 同时命中也不会回退 LLM。 |
| 2026-07-10 20:23 CST | 验证 Conversation Skills 改造 | `npm run build`、`npm run test:run`、本地/远程 Compose 配置和 `git diff --check` 均通过，全量 19 个测试文件、154 个用例通过；API 镜像首次构建因 300 秒超时终止，缓存后以 600 秒重跑成功并确认 `conversation-skills` 已复制进镜像。 |
| 2026-07-11 00:35 CST | 将 Conversation Skills 升级为商户数据驱动策略 | 新增通用 `CommercialEvidence`/`CommercialResolution`，区分 Catalog 商品标价、SKU 当前价、租户 Tool 客户报价/优惠、业务评估和人工待处理；租户通过 `settings.conversationSkillPolicies`、Flow `policy` 与 HTTP Tool `evidenceMapping` 配置差异，核心代码不保存商户价格、折扣或行业规则。 |
| 2026-07-11 00:35 CST | 闭环商业证据、组合仲裁与人工门禁 | 新增 `getProductById` 和生产 `query_product_price` Flow；商业 Flow 强制 allowlist、claim 和 subject，忽略 Tool 自由价格 reply；价格/Trust Primary 可在普通或活跃 Flow 中仲裁，Empathy 只作 Supporting；冲突写入可审计 pending handoff 并冻结自动处理。 |
| 2026-07-11 00:35 CST | 增加 Conversation Skills 场景评测 | 新增商业证据、五类价格策略、Catalog/SKU、HTTP evidence mapping、Trust 分类/过期/商品不匹配/冲突、Empathy 抑制、Flow 中断、pending handoff、replyHint 隔离和配置拒绝测试；全量测试扩展到 20 个文件、182 个用例。 |
| 2026-07-11 13:44 CST | 收敛 Runtime 工具结果与回复治理 | `ToolExecutor` 不再写入 `context.temp.toolResults`，由 `StateTracker.applyToolResults()` 统一记录工具结果并应用 output mapping；非商业工具 `reply` 进入 `SafetyRenderer.planToolReply()` 与 `HumanStyleRenderer`，未授权金额、优惠、保证类回复安全降级；tenant HTTP `replyField` 回复在策略事件中标记 `legacyToolReplySource=tenant_http_replyField`。 |
| 2026-07-11 13:44 CST | 验证 Runtime 工具回复治理 | `npm run test:run -- test/runtime-service.test.ts`、`npm run test:run -- test/tool-execution.test.ts`、`npm run test:run -- test/human-policy-rendering.test.ts`、`npm run build`、`git diff --check`、`npm run test:run` 均通过；全量 22 个测试文件、208 个用例通过。 |
| 2026-07-11 13:56 CST | 补齐 Skill statePatch 与 renderer 覆盖 | `incrementPriceRequestCount` 可由 `StateTracker.applyPolicyDecision()` 集中应用，并通过临时标记避免与消息预更新重复计数；新增 Skill fallback 回复经 Safety/HumanStyle renderer、价格请求计数、忽略槽位 patch 的回归测试。 |
| 2026-07-11 14:35 CST | 抽取 Runtime Pipeline 低风险边界 | 新增 `ContextBuilder` 负责租户校验、session/user 加载、RuntimeContext 创建和 user signal 注入；新增 `ResponseRenderer` 封装模板渲染、slot 插值、姓氏追问、商业证据渲染和非商业工具 reply 安全判断；`RuntimeService` 改为委托新边界并保留原行为。 |
| 2026-07-11 14:41 CST | 抽取 Runtime 事件记录边界 | 新增 `EventRecorder` 负责 conversationId 生成复用、底层事件写入、状态更新事件展开和 Flow 状态转移事件记录；`RuntimeService` 保留 policy payload 组装与 allowedTools 判断，事件落库职责改为委托 `EventRecorder`。 |
| 2026-07-11 15:00 CST | 抽取 Runtime Action 执行边界 | 新增 `ActionExecutor` 执行 `AgentDecision` 与 `AgentPlan`，迁移 start/interrupt/continue/resume/clear Flow、slot 更新和 knowledge 调用；`RuntimeService` 保留 ToolLoop/商业证据/事件 payload 组装，并通过 `runActiveFlow` 回调连接下一阶段 ToolLoop 拆分。 |
| 2026-07-11 15:10 CST | 抽取 Runtime ToolLoop 边界 | 新增 `ToolLoop` 承载 FSM 循环、工具权限、工具执行失败隔离、工具结果入状态、非商业/商业 after-tool 回复决策、Flow 完成和坏工具 Flow 停止；`RuntimeService` 仅保留策略事件摘要和 allowedTools 查询，阶段 B Runtime Pipeline 拆分完成。 |
| 2026-07-11 15:14 CST | 正式化 PolicyDecision 工具声明语义 | `PolicyDecision` 新增 `requestedTools`，保留 `allowedTools` 为 legacy alias；`policy_decided` 事件记录 `requestedTools`、`statePatchKeys` 和 `responseStrategy` 摘要；新增测试确认 Skill requestedTools 不能绕过 Flow state `policy.allowedTools` 与 `ToolPolicy` 的最终授权边界。 |
| 2026-07-11 15:20 CST | 完成 Runtime Governance 阶段 D/E | Runtime Flow DSL 与 Admin contract 已同步 `slotPolicy`、`policy.allowedTools`、`commercialClaim`、`subjectKeySlot` 和可选 `action/style/constraints/riskLevel`；事件 payload 新增 `turnId`、`decisionId`、`toolCallId`，不改 DB schema；Admin 会话回放新增 policy/state 筛选、摘要和关联 ID 展示；Tool 表单标记 `replyField` 为 legacy 兼容能力。 |
| 2026-07-11 15:20 CST | 验证 Runtime Governance 阶段 D/E | `npm run build` 通过；`npm run test:run -- test/fsm-engine.test.ts test/runtime-boundaries.test.ts test/runtime-service.test.ts` 通过；`npm run test:run` 通过，23 个测试文件、219 个用例通过；`npm run build`（admin）通过；`git diff --check` 通过。 |
| 2026-07-11 17:00 CST | 拆分服务区域与详细地址槽位 | 新增 `service_region` 会话槽位及中文城市、区县提取，纯区域不再写入 `service_address`；服务咨询先确认区域，明确预约后才收详细地址，并限制 active Flow 只抽取仍缺失槽位，避免详细地址覆盖既有区域。 |
| 2026-07-11 17:00 CST | 收紧 Intento 回复润色边界 | `reply_hint` 新增必需配对的 `reply_hint_slot`，仅当目标槽位与 FSM 执行后的当前缺失槽位完全一致时才允许覆盖 Flow 提示；无目标槽位、槽位不匹配、Flow 已切换或商业 Tool 已执行时均安全回退 Flow 原回复。 |
| 2026-07-11 17:10 CST | 验证区域槽位与 reply_hint 边界 | `pnpm run build`、定向 4 个测试文件 57 个用例、`pnpm run test:run` 和 `git diff --check` 均通过；全量 23 个测试文件、221 个用例通过。 |
| 2026-07-11 17:17 CST | 修复一键生成服务 Flow 模板与 reply_hint 契约 | 推荐模板新增 `service_price_inquiry`，固定面积→区域顺序且不收详细地址；`service_inquiry` 固定先收区域，`service_request` 按区域→详细地址→场所→面积→时间→联系方式收集；Intento schema 强制 `reply_hint` 与 `reply_hint_slot` 成对出现。未修改租户数据库。 |
| 2026-07-11 17:17 CST | 验证服务 Flow 生成修复 | `pnpm run build` 通过；`pnpm vitest run test/intento.test.ts test/intent-routing.test.ts test/slot-extraction.test.ts test/agent-runtime.test.ts test/runtime-service.test.ts` 通过，5 个测试文件、72 个用例通过；`pnpm --filter convo-admin typecheck` 通过。 |
| 2026-07-11 17:20 CST | 修复意图新增规则并补齐服务 Flow 查询 | 意图新增规则不再硬依赖 `crypto.randomUUID()`，增加 Web Crypto 与随机 ID 降级；服务咨询 Tool 查询纳入区域，价格咨询补齐服务项目、面积、区域和商品查询，仍不提前收集详细地址。 |
| 2026-07-11 17:20 CST | 验证意图与 Flow 管理修复 | 后端 `pnpm run build && pnpm run test:run` 通过，23 个文件、222 个用例通过；Admin typecheck、1 个定向测试、生产构建通过；`git diff --check` 通过。 |
| 2026-07-11 17:42 CST | 改为租户数据驱动生成服务 Flow | 删除 Admin 静态行业模板，新增后端租户感知生成接口与纯 Factory；仅使用 active 服务商品，根据业务资料摘要、商品分类和 `serviceFields` 确定性生成咨询、预约、询价草稿；普通商品不参与，未知字段忽略并警告，地址与联系方式仅预约 Flow 收集。 |
| 2026-07-11 17:42 CST | 验证动态服务 Flow 生成 | 后端 build、Factory 6 个定向用例和全量 24 个文件、228 个用例通过；Admin typecheck、测试、生产构建通过；`git diff --check` 通过。未修改现有租户数据，已有同名 Flow 不覆盖、不发布。 |
| 2026-07-11 18:20 CST | 闭环区域、预约地址与 reply_hint 边界 | 动态预约 Flow 固定执行服务需求→区域→商品查询→预约确认→详细地址，客户明确确认后才收详细地址；敏感地址与联系方式仅在当前槽位主动询问时提取；Tool input 支持多槽位模板插值，任意 Tool 执行结果禁止被 hint 覆盖；reply_hint 新增槽位语义词守卫并移除跨意图直接回复绕过；Intento 接收当前已收槽位。 |
| 2026-07-11 18:20 CST | 验证服务 Flow 严格边界 | `pnpm run build`、定向 5 个文件 69 个用例、全量 24 个文件 230 个用例通过；Admin typecheck、测试、生产构建通过；`git diff --check` 通过。当前商品数据未定义结构化服务覆盖区域，系统只收集区域并保守提示仍需确认，不虚构自动范围判定。 |
| 2026-07-11 20:31 CST | 实施 ProductSnapshot 后端统一上传链路 | 上传 API 优先解析 v1，旧淘宝 payload 集中转换；增加平台 URL 校验、租户快照幂等预查与 PostgreSQL 23505 并发回读；先保存 Job/原始 Upload，再写 Adapter 结果、Preview 追溯及失败 diagnostics；Preview 响应仅增加 `snapshotUploadId`。 |
| 2026-07-11 20:31 CST | 收紧 manualLock 来源字段合并 | `skip_locked` Apply 进入安全更新路径，仅合并平铺来源字段、Snapshot 标识及嵌套 `source`/`diagnostics`，不覆盖商品业务字段；`npm run test:run -- test/product-snapshot.test.ts test/product-import.test.ts` 通过 16 个用例，`npm run build` 通过。 |
| 2026-07-11 20:49 CST | 升级 EcomAssistant ProductSnapshot 上传边界 | 保留四个平台旧采集器并集中转换为 ProductSnapshot v1，平台收敛为 `1688`/`icbu`/`taobao`/`tmall`；新采集生成 UUID，失败重试复用完整待上传快照，成功后清除；补齐 evidence、diagnostics，Background 错误平台读取 `source.platform`，登录入口改用已配置 API Base URL。`node --check` 与插件差异格式检查通过。 |
| 2026-07-11 20:46 CST | 修复 ProductSnapshot QA 必须项 | Adapter 失败保留 collector diagnostics；manualLock 嵌套字段改明确白名单；约束检查绑定目标表；旧 payload 转换后统一二次 schema 校验；23505 支持 cause 链；unknown 嵌套值增加深度、数组、对象及字符串规模限制；evidence 使用实际采集字段路径。 |
| 2026-07-11 20:46 CST | 接通 EcomAssistant 统一上传链路 | 调查确认既有 plugin token 仅面向 page-analysis，无法证明可安全映射 snapshot tenant/session；插件改读 `snapshotUploadEndpoint`、`snapshotSessionId`、`snapshotUploadToken`，调用后端一次性会话上传 API，不伪造 session、不绕过 token 校验且不记录 token；动态 endpoint 配合 `<all_urls>` host permission。 |
| 2026-07-11 20:46 CST | 验证 ProductSnapshot QA 修复 | 定向测试 2 个文件、20 个用例通过；`npm run build` 通过；EcomAssistant background/content/auth-content 的 `node --check` 全部通过。首次定向测试因新增测试对象括号错误失败，修正后通过。 |
| 2026-07-13 13:57 CST | 对齐 EcomAssistant 一次性 Upload Code 上传 | Background 改为从 `chrome.storage.local` 读取 `apiBaseUrl + uploadCode`，按 item-snapshot 相同规则拆码、规范化 origin 并上传 ProductSnapshot；Content 未配置时通过 prompt 保存 Code 后直接上传，失败重试继续复用 `pendingSnapshot`，失效响应清除 Code；移除 Plugin Auth 消息、状态逻辑、manifest 注入及 `auth-content.js`。 |
| 2026-07-13 13:57 CST | 更新 EcomAssistant Upload Code 文档 | README 已说明 Code 生成、配置、上传、失效重配与重试行为。 |
| 2026-07-13 14:03 CST | 验证 EcomAssistant Upload Code 对齐 | `node --check` 检查 background/content/page-bridge 通过；`pnpm run test:run` 全量 25 个文件、244 个用例通过；`pnpm run build` 通过；首次 `git diff --check` 因 README 原有 CRLF 与新增 LF 混用报告尾随空白，统一 README 为 LF 后复检通过。 |
2026-07-15：对比主目录与 `.kilo/worktrees/regular-form`。确认 `regular-form` 分支提交 `ea1442b` 是 `main` 的祖先，`main` 已包含该分支全部 7 个历史提交，无需执行 merge。主目录另有 18 个未提交文件，主要是 EcomAssistant 商品快照导入改动；未修改或清理用户现有变更。
