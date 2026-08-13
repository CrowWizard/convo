# 租户测试、默认问候与通用称呼计划

> 状态：已完成并归档。后续正式决策如下：`tenant_agents` 的默认 Agent `displayName` 是机器人身份唯一真源，
> 租户必须设置非空身份后才能使用 Admin Test；问候语和身份回复都必须引用同一身份，称呼收集默认关闭，
> greeting 不追加问姓。Admin Test Session 由后端强制包装为 `admin-test:${actorId}:${token}`，不与真实客户
> Session 共用命名空间。支持通过 Responses API 根据机器人身份、persona 和业务资料显式生成问候语，生成结果
> 和手工保存结果都必须包含完整身份名。真实 PostgreSQL 集成测试覆盖租户权限、既有 greeting 不覆盖、默认
> Agent upsert、Greeting 发布版本、AI 生成输入和 Session 隔离。

## 背景

- 当前后台已有租户管理员导航、Flow 编辑、业务上下文、会话事件和商品服务能力。
- 当前只有平台管理员可用的 `/api/admin/tenants/:id/test` 租户健康检查，租户管理员没有用于验证真实回复效果的测试菜单。
- 根目录已有 `flows/greeting.yaml`，但租户侧不保证默认存在已发布 `greeting` Flow，问候回复也只能通过 YAML 间接改。
- 当前客服自称规则已存在于 `customer-chat-provider.ts` 的兜底 LLM prompt，但 Flow 回复、工具回复和 greeting 回复不统一受控。
- 当前 `SlotManager` 默认没有抽取器；单纯在 YAML 里加 `customer_last_name` 状态，用户回复“王”时不一定能写入 slot。

## 已确认决策

- 本轮实施范围：落地需求 1、2、5。
- 需求 3、4、6 仅记录设计拷打问题，暂不实现。
- 测试菜单的测试消息复用真实运行时，但必须标记为测试数据。
- 测试消息使用 `channel=admin-test`、独立 user/session 前缀，并写入 `metadata.isTest=true`。
- 普通“会话与事件”默认过滤测试数据；新增测试页展示测试记录与事件。
- “组合”本轮按“每个租户”解释，不引入商品服务级或渠道级 greeting。
- 每个租户应有默认已发布 `greeting` Flow，问候回复由租户配置 `greetingReply` 控制。
- 新增“测试”菜单，页面内包含“试聊”和“基础话术设置”。
- 通用称呼采用非阻塞收集：先回答用户当前业务问题，再在回复末尾追加问姓话术。
- 用户后续只回复“王/我姓王/免贵姓王”时，写入全局 `session.slots.customer_last_name=王`。
- 身份问题直接回复“我是{默认客服名}”，不启动普通业务 Flow。

## 不做范围

- 不实现 Langfuse 风格审计、打分、改进闭环。
- 不实现商品服务模板自动演进或系统模板推荐改进。
- 不实现外接法人、工商、经营情况查询服务。
- 不引入新的 workflow 编排表或大规模 DSL 重构。
- 不把测试消息直接混入普通客户会话列表。

## 方案要点

### 测试菜单

1. 新增租户侧导航项“测试”。
2. 新增前端页面，例如 `admin/src/features/testing/TenantTestPage.tsx`。
3. 页面提供测试输入框、发送按钮、回复展示、公开状态展示和最近测试记录。
4. 测试请求走 Admin API，不直接从前端调用 `/api/chat`。
5. Admin API 负责校验租户权限，生成受控测试 message：
   - `tenantId` 来自当前租户 scope。
   - `channel` 固定为 `admin-test`。
   - `userId` 使用 `admin-test:${actor.id}` 或类似稳定前缀。
   - `sessionId` 支持页面创建/重置，默认 `admin-test:${actor.id}:${uuid}`。
   - `metadata` 写入 `{ isTest: true, source: "admin", accountId }`。
6. `registerAdminRoutes` 或新增 Admin route 注册器需要拿到 `RuntimeService` 依赖。
7. 普通会话列表默认排除 `channel=admin-test`。
8. 测试页可通过专用 Admin API 查询 `channel=admin-test` 的会话和事件。

### 默认 greeting

1. 在租户创建、租户初始化或首次访问测试/话术配置时保证 `greeting` Flow 存在。
2. 默认 `greeting` Flow 使用 terminal prompt，但 prompt 内容从租户设置派生。
3. 新增租户设置字段：
   - `greetingReply`: 问候回复。
   - `identityReplyTemplate`: 身份回复模板，可默认为 `我是{{agentName}}`。
   - `askCustomerLastNamePrompt`: 问姓追加话术，可默认为 `顺便问下老板贵姓？`。
   - `customerTitleSuffix`: 称呼后缀，可默认为 `总`。
   - `collectCustomerLastName`: 默认 `true`。
4. 保存 `greetingReply` 时同步生成或更新 `greeting` 草稿并发布，避免运行时读取旧 YAML。
5. 已存在租户通过懒初始化或一次性补齐逻辑获得默认 `greeting`，不得覆盖租户已有发布版本，除非用户明确保存新问候语。

### 通用称呼与身份回答

1. 在 `DefaultAgentRuntime` 或 `RuntimeService` 增加租户级话术策略，避免要求每个 YAML 手工加状态。
2. 身份问题优先级高于普通业务意图，命中“你是谁/你是机器人吗/你是什么客服”等表达时直接回复身份模板。
3. 非阻塞称呼收集在最终回复生成后处理：
   - 若 `collectCustomerLastName=true`。
   - 若 session 中没有 `customer_last_name`。
   - 若当前消息本身不是纯姓氏回复。
   - 若回复不是身份回复。
   - 则在业务回复末尾追加 `askCustomerLastNamePrompt`。
4. 增加轻量姓氏抽取规则，覆盖：
   - 单字或复姓：`王`、`欧阳`。
   - `我姓王`、`姓王`、`免贵姓王`。
   - 避免把普通业务短词误识别成姓氏。
5. 当用户消息被识别为姓氏回复时：
   - 写入 `session.slots.customer_last_name`。
   - 回复 `王总，后面我就这样称呼您。` 或租户配置模板。
   - 不重复启动上一轮已完成的业务 Flow。
6. prompt 渲染已支持 `$slots.customer_last_name`，已有 Flow 可自然使用 `王总`。

## 受影响文件

- `src/app.ts`
- `src/admin/http/admin-routes.ts` 或新增 `src/admin/http/admin-test-routes.ts`
- `src/runtime/runtime.service.ts`
- `src/agent/default-agent-runtime.ts`
- `src/agent/customer-chat-provider.ts`
- `src/runtime/tenant-runtime-config.ts`
- `src/storage/postgres/conversation-event-store.ts`
- `src/types/events.ts`
- `admin/src/shell/navigation.ts`
- `admin/src/App.tsx`
- `admin/src/lib/contracts.ts`
- `admin/src/lib/endpoints.ts`
- 新增 `admin/src/features/testing/TenantTestPage.tsx`
- 相关测试文件：`test/runtime-service.test.ts`、`test/agent-runtime.test.ts`、必要时新增 Admin API 测试。

## 实施步骤

1. 后端契约
   - 增加测试消息输入/输出 schema。
   - 增加基础话术设置 schema。
   - 前后端 `contracts.ts`、Admin API 解析保持同步。

2. Admin 测试 API
   - 让 Admin route 能访问 `RuntimeService`。
   - 新增发送测试消息接口。
   - 新增测试会话列表接口，限定当前租户且只查 `channel=admin-test`。
   - 复用现有事件查询接口或提供测试专用事件接口。

3. 会话标记与过滤
   - `message_received` 事件 payload 写入 message metadata。
   - `PostgresConversationEventStore` 创建 conversations 时写入测试 metadata。
   - 普通 `/api/admin/conversations` 默认排除 `admin-test`。
   - 测试页专用接口只查询 `admin-test`。

4. greeting 初始化与配置
   - 增加租户话术设置读取/保存 helper。
   - 保存 `greetingReply` 时确保 `greeting` Flow 草稿/发布版本存在。
   - 不覆盖已有租户自定义 `greeting`，除非通过话术设置保存。

5. 通用身份与称呼逻辑
   - 增加身份问题识别规则。
   - 增加姓氏抽取规则。
   - 在最终回复后追加问姓话术。
   - 处理纯姓氏回复并写入 session slot。
   - 确保已有 `$slots.customer_last_name` prompt 插值继续工作。

6. 前端测试页
   - 新增导航和路由。
   - 页面上半部分做试聊。
   - 页面下半部分做 `greetingReply`、身份模板、问姓话术、称呼后缀配置。
   - 展示最近测试记录和事件入口。

7. 测试与验证
   - 后端构建：`pnpm run build`。
   - 后端测试：`pnpm run test:run`。
   - Admin 类型检查：`pnpm --filter convo-admin typecheck`。
   - Admin 构建：`pnpm --filter convo-admin build`。
   - 增加回归用例：
     - 租户管理员可发送测试消息。
     - 测试消息写入 `admin-test` 且普通会话列表过滤。
     - greeting 默认存在且可通过设置修改。
     - 身份问题回复默认客服名。
     - 首轮业务回复追加问姓。
     - 用户回复姓氏后写入 `customer_last_name` 并后续称呼 `王总`。

## 风险与防护

- 测试数据污染指标：必须用 `channel=admin-test` 和 `metadata.isTest=true` 双重标记。
- 姓氏误识别：只在短文本和明确“姓/贵姓”结构下抽取，避免把“除虫/昆山/价格”当姓氏。
- Flow 覆盖风险：默认 greeting 补齐不得覆盖已有发布 Flow。
- 话术配置和 Flow YAML 双写风险：保存 `greetingReply` 时以后端生成 Flow 为准，前端不要让用户同时手改 greeting YAML 和话术配置产生不一致。
- Admin 权限风险：测试接口必须走 `resolveTenantScope`，租户管理员只能测试自身租户。

## 暂缓设计拷打清单

### Langfuse 式审计与改进 workflow

- 先定义“改进”的闭环对象：意图识别、Flow 路径、工具结果、最终回复、商品事实，不能混成一个万能审计。
- 需要区分测试会话、真实客户会话和标注样本。
- 需要定义谁能标注、谁能发布改进、发布后如何回滚。
- 需要先有稳定 trace/span 模型，再谈评分和 prompt/Flow 自动优化。

### 商品服务模板自动改进

- 先回答“系统模板”是否允许被单个租户反馈反向污染。
- 类似家政与除虫的共性字段可以抽象为行业模板，但新增字段必须经过平台审核。
- 不应让租户随手添加字段后自动改全局模板，否则会把个别业务噪声扩散到所有租户。
- 推荐未来设计为：租户字段提案 -> 聚类 -> 平台审核 -> 系统模板版本发布。

### 外接法人/经营信息采集

- 先确认是否真的需要客服链路实时查工商信息，还是只需要收集线索后人工审核。
- 公司法人、经营情况属于高敏业务数据，必须明确数据来源、授权、用途和保存周期。
- 外部查询失败时不能阻断核心客服流程，应作为可降级 enrichment。
- 推荐未来先做“线索字段采集 + 外部服务适配器接口”，不要直接绑定某一家数据源。

## 交付备注

- 本计划只授权创建/修改实现所需源码、测试和必要契约文件。
- 若实现阶段需要数据库结构新增，应同步更新 Drizzle schema、`create-tables.ts` 和本地验证记录。
- 当前规划阶段未修改源码，也未执行构建测试。
