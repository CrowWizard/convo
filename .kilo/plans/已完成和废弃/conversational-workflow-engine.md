# Conversational Workflow Engine 实施计划

> 状态：已完成并归档。本计划建立的 TypeScript 模块化对话工作流引擎、Runtime Context、FSM、Flow Stack、
> Slot、Intent、Tool、Knowledge、Redis/PostgreSQL 持久化、Fastify API、YAML Flow、测试和运行文档均已落地。
> 后续多租户、策略治理、多渠道、商品导入、引用消解和 Responses API 等能力均在该基础上继续演进。
> 2026-08-13 完成最后收尾：补充独立 RegexExtractor 并接入生产 Composition Root，更新 README 当前 Runtime
> 管线；`pnpm build`、28 个测试文件 278 项测试和 `git diff --check` 均通过。

## 目标与边界

- 从空仓库创建一个完整可运行的生产级 TypeScript Conversational Workflow Engine 项目。
- 技术栈固定为 Node.js 22+、TypeScript 5+、ESM、Fastify、Redis、PostgreSQL、Drizzle ORM、Zod、Vitest、yaml。
- 严格启用 `strict`，不使用 `any`，以 `unknown`、Zod schema、显式领域类型保证类型安全。
- 按用户要求实现 Channel Layer、Conversation Runtime、Runtime Context、FSM Flow Engine、Agent、Knowledge、Tools、Slot、Intent、Storage、Drizzle Schema、YAML Flow 示例、README、环境变量配置和单元测试。
- 不生成 Demo 页面或玩具代码；示例 Flow 和 Tool 作为可测试的内置能力存在。
- 不绑定具体 Web Chat、Intento SDK 或 LLM SDK，全部通过接口与 Adapter 隔离。
- 用户要求“禁用快照继续”，后续实施不执行快照相关流程或命令。

## 当前仓库状态

- 仓库根目录目前只有 `.git/` 和 `.kilo/`。
- `.kilo/` 已有 Kilo 插件依赖与空的 `.kilo/plans/` 目录。
- 应用项目将直接创建在仓库根目录，避免修改 `.kilo/node_modules` 等现有工具产物。

## 架构方案

### 方案对比

- 推荐方案：分层模块化单体。
- 优点：启动成本低、测试简单、依赖注入清晰、适合从零交付完整运行项目，后续可拆分为服务。
- 缺点：进程级边界不如微服务强。

- 备选方案：多包 Monorepo。
- 优点：领域边界更强，适合大型团队并行开发。
- 缺点：初始样板更多，依赖与构建复杂度更高，不利于本次一次性交付完整可运行项目。

- 决策：采用分层模块化单体，使用接口、DI Container 和模块目录保持低耦合，为未来 Agent 架构和服务化拆分预留边界。

## 目录结构

后续创建如下结构：

```text
src/
  app.ts
  server.ts
  api/
    chat.controller.ts
  runtime/
    runtime.service.ts
    runtime-context.ts
    runtime-container.ts
  flow/
    flow-loader.ts
    flow-registry.ts
    flow-types.ts
  fsm/
    fsm-engine.ts
    transition-evaluator.ts
  stack/
    flow-stack-manager.ts
  slot/
    slot-manager.ts
    slot-extractor.ts
    regex-extractor.ts
    llm-extractor.ts
    slot-validator.ts
  intent/
    intent-recognition-adapter.ts
    intento-adapter.ts
    rule-based-adapter.ts
  knowledge/
    knowledge-provider.ts
    in-memory-knowledge-provider.ts
  tools/
    tool.ts
    tool-registry.ts
    tool-executor.ts
    built-in-tools.ts
  agent/
    agent-runtime.ts
    default-agent-runtime.ts
  storage/
    redis/
      redis-client.ts
      session-store.ts
    postgres/
      user-store.ts
      conversation-event-store.ts
  db/
    drizzle.ts
    schema/
      users.ts
      conversations.ts
      conversation_events.ts
      index.ts
  types/
    message.ts
    events.ts
    reply.ts
  config/
    env.ts
flows/
  return_product.yaml
  query_shipping.yaml
test/
  fsm-engine.test.ts
  flow-stack-manager.test.ts
  interrupt-resume.test.ts
  slot-extraction.test.ts
  intent-routing.test.ts
  tool-execution.test.ts
  redis-persistence.test.ts
  knowledge-provider.test.ts
  agent-runtime.test.ts
  runtime-service.test.ts
```

根目录创建：

```text
package.json
tsconfig.json
vitest.config.ts
drizzle.config.ts
.env.example
README.md
operations-log.md
```

## 核心实现步骤

### 1. 工程初始化

- 创建 `package.json`，配置 `type: module`、Node.js 22 engine、脚本：`dev`、`build`、`start`、`test`、`test:run`、`db:generate`、`db:migrate`。
- 安装依赖：`fastify`、`zod`、`yaml`、`ioredis`、`postgres`、`drizzle-orm`、`dotenv`。
- 安装开发依赖：`typescript`、`tsx`、`vitest`、`@types/node`、`drizzle-kit`。
- 创建 `tsconfig.json`，启用 `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`moduleResolution: NodeNext`、`module: NodeNext`。
- 创建 `.env.example`，包含 `PORT`、`DATABASE_URL`、`REDIS_URL`、`INTENTO_ENDPOINT`、`INTENTO_API_KEY`、`FLOW_DIRECTORY`。

### 2. 领域类型与 Runtime Context

- 在 `runtime-context.ts` 定义 `TempState`、`SessionState`、`UserState`、`TenantState`、`RuntimeContext`。
- 在 `flow-types.ts` 定义 `FlowDefinition`、`FlowStateDefinition`、`FlowRuntimeState`、`FlowSnapshot`、`FlowStateName`。
- 在 `types/message.ts` 定义统一 `IncomingMessage`，通过 Zod 校验 Chat API 请求。
- 所有动态 `Record<string, unknown>` 都通过 Zod 或窄化函数消费，避免隐式不安全访问。

### 3. 配置与依赖注入

- `config/env.ts` 使用 Zod 从 `process.env` 解析配置。
- `runtime-container.ts` 提供轻量 DI Composition Root，组装 Redis Store、Postgres Store、FlowRegistry、FSM、SlotManager、Intent Adapter、ToolExecutor、KnowledgeProvider、AgentRuntime、RuntimeService。
- 不引入大型 DI 框架，减少运行时魔法和反射依赖。

### 4. Drizzle 与 PostgreSQL

- `db/drizzle.ts` 使用 `postgres` driver 和 Drizzle 初始化连接。
- Schema：
- `users`：`id`、`tenant_id`、`profile jsonb`、`created_at`、`updated_at`。
- `conversations`：`id`、`tenant_id`、`user_id`、`channel`、`metadata jsonb`、`created_at`、`updated_at`。
- `conversation_events`：`id`、`tenant_id`、`conversation_id`、`user_id`、`session_id`、`type`、`payload jsonb`、`created_at`。
- 定义 `ConversationEventType` 联合类型，覆盖 `message_received`、`intent_detected`、`flow_started`、`flow_interrupted`、`flow_resumed`、`slot_updated`、`state_transition`、`tool_called`、`tool_completed`、`flow_completed`。
- Store 层只暴露接口方法，不让 Runtime 直接依赖 Drizzle 查询细节。

### 5. Redis Session Persistence

- `SessionStore` 接口实现 `loadSession()`、`saveSession()`、`deleteSession()`。
- Redis key 采用 `tenant:{tenantId}:session:{sessionId}`。
- 使用 Zod 校验反序列化后的 SessionState，防止脏数据污染运行时。
- 测试中提供 `InMemorySessionStore`，Redis 持久化测试优先使用可替换 fake，避免单测依赖外部服务；真实 Redis 类保持可运行。

### 6. Flow YAML DSL

- `flow-loader.ts` 从 `flows/*.yaml` 加载并通过 Zod 校验。
- 支持字段：`name`、`intent`、`initial_state`、`states`。
- State 支持：`slot`、`prompt`、`next`、`transitions`、`tool`、`terminal`。
- `flow-registry.ts` 维护按 flow name 和 intent 的索引，提供 `getByName()`、`getByIntent()`、`list()`。
- 提供 `return_product.yaml` 和 `query_shipping.yaml`，覆盖普通槽位收集、工具调用、terminal、interrupt/resume 测试场景。

### 7. FSM Engine

- `fsm-engine.ts` 实现：
- `startFlow(flow, session)`：设置 `activeFlow`，初始化 `FlowRuntimeState` 当前 state。
- `advance(flow, session, context)`：根据当前 state 执行 slot、branch、tool、terminal 推进。
- `resume(flow, session)`：读取现有 `flowStates` 恢复当前 state。
- `complete(flow, session)`：标记 terminal 并清理/弹栈。
- `getCurrentState(flow, session)`：返回当前 DSL state。
- `transition-evaluator.ts` 负责分支选择：优先读取 state slot value，再根据 `transitions` 映射目标状态，找不到则保持当前 state 并返回 prompt。
- FSM 不直接访问 Redis、Postgres、HTTP 或 Fastify。

### 8. Flow Stack Manager

- `pushFlow()`：当前 active flow 存入 `flowStack`，新 flow 设为 active。
- `popFlow()`：完成当前 flow 后恢复上一个 snapshot。
- `resumePreviousFlow()`：弹栈并恢复 active flow。
- `activeFlow()`：返回当前 active flow name。
- Interrupt 场景：active flow 槽位未满足时识别出新 intent，记录 `flow_interrupted`，push 新 flow；新 flow 完成后记录 `flow_resumed`。

### 9. Slot System

- `SlotExtractor` 接口：`extract(text, requiredSlots)`。
- `RegexExtractor` 支持 `orderId`、`email`、`phone`、`amount`，返回 `Record<string, unknown>`。
- `LLMExtractor` 只实现接口和可配置占位实现，不绑定模型；默认返回空对象或通过构造注入 provider。
- `SlotValidator` 根据内置规则校验 slot 类型和值，例如金额大于 0、email 格式有效。
- `SlotManager` 实现 `extractSlots()`、`mergeSlots()`、`validateSlots()`、`missingSlots()`、`nextPrompt()`。

### 10. Intent Recognition

- `IntentRecognitionAdapter` 接口实现 `recognize(text, context?)`。
- `IntentoAdapter` 通过 HTTP 调用 Intento Service，不依赖 SDK；读取 `INTENTO_ENDPOINT` 和可选 API Key。
- `RuleBasedIntentRecognitionAdapter` 作为本地可测试 fallback，识别退货、查物流等基础意图。
- Runtime 依赖接口，不依赖具体 Adapter，未来可接 OpenAI、Gemini、Claude。

### 11. Tool System

- `Tool` 接口包含 `name`、`description`、`schema: ZodSchema`、`execute(input, context)`。
- `ToolRegistry` 支持 register/get/list，禁止重复注册。
- `ToolExecutor` 根据工具 schema 解析输入，记录调用结果到 `context.temp.toolResults`。
- 内置工具：`queryShipping`、`createTicket`、`createReturnRequest`。
- 工具实现使用可预测返回值，保证单测稳定；真实外部系统以后通过 Tool Adapter 接入。

### 12. Knowledge Engine

- `KnowledgeProvider` 接口：`search(query, context)`。
- `InMemoryKnowledgeProvider` 作为基础实现，保持与 Flow 解耦。
- 返回 `KnowledgeResult[]`，包含 `id`、`title`、`content`、`score`、`metadata`。
- Runtime 或 Agent 可调用 Knowledge，Flow Engine 不直接依赖 Knowledge。

### 13. Agent Runtime

- 定义 `AgentDecision` 联合类型：`call_tool`、`call_knowledge`、`start_flow`、`continue_flow`、`reply`。
- `DefaultAgentRuntime` 基于 RuntimeContext 做基础决策：active flow 优先继续；识别到 intent 则启动 flow；否则可查 Knowledge 或返回 fallback reply。
- Agent 层不实现复杂多 Agent 框架，只提供面向未来扩展的决策接口。

### 14. Runtime Service 与消息管线

- `RuntimeService.handleMessage(message)` 实现用户要求的 Pipeline：
- 载入 Runtime Context：temp 初始化、Redis session、Postgres user、tenant settings。
- 记录 `message_received`。
- 若存在 active flow：先做当前 state slot extraction；成功则 FSM advance；失败则做 intent recognition。
- 若识别出新 intent 且不同于 active flow intent：push flow，记录 `flow_interrupted` 和 `flow_started`。
- 若无 active flow：intent recognition 后 start flow。
- 执行动作：slot prompt、tool、terminal、fallback reply。
- 持久化 Redis session，记录事件流。
- 返回 `{ reply, state }`，state 中暴露安全裁剪后的 session/flow 状态。

### 15. Fastify API

- `app.ts` 创建 Fastify app、注册 `/api/chat`。
- `server.ts` 负责读取 env 并启动 HTTP Server。
- `chat.controller.ts` 使用 Zod 校验请求：`userId`、`sessionId`、`tenantId`、`channel`、`message`、可选 `metadata`。
- 响应结构：`{ reply: string, state: Record<string, unknown> }`。
- Controller 只做协议适配，不包含业务编排。

### 16. 测试计划

- `fsm-engine.test.ts`：start、advance、branch、terminal、getCurrentState。
- `flow-stack-manager.test.ts`：push、pop、activeFlow、resumePreviousFlow。
- `interrupt-resume.test.ts`：return_product 中断到 query_shipping，完成后恢复 return_product。
- `slot-extraction.test.ts`：orderId、email、phone、amount 提取与校验失败场景。
- `intent-routing.test.ts`：RuleBased adapter 启动正确 flow，未知 intent fallback。
- `tool-execution.test.ts`：schema 校验、成功执行、未知工具错误。
- `redis-persistence.test.ts`：SessionStore 序列化、反序列化、删除；外部 Redis 不可用时使用 fake 覆盖核心契约。
- `knowledge-provider.test.ts`：search 返回排序与空结果。
- `agent-runtime.test.ts`：continue_flow、start_flow、reply decision。
- `runtime-service.test.ts`：端到端消息管线与事件写入 fake store。

### 17. 文档与运行说明

- `README.md` 包含：架构图、目录说明、环境变量、安装、构建、测试、运行、Drizzle 迁移、Flow DSL、Tool 扩展、Intent Adapter 扩展、Knowledge Provider 扩展。
- `operations-log.md` 记录后续实施中的关键操作、验证命令和结果，满足全局透明记录要求。

## 验证命令

后续实施完成后本地执行：

```bash
npm install
npm run build
npm run test:run
```

如需要真实服务验证，再执行：

```bash
npm run db:generate
npm run dev
```

## 风险与控制

- 风险：真实 Redis/PostgreSQL 在当前环境可能不可用。
- 控制：生产实现完整保留，单测使用 fake store 验证契约；README 说明真实环境启动方式。

- 风险：一次性文件较多，容易出现导入路径或 ESM 配置问题。
- 控制：先建立类型与基础模块，再分批跑 `npm run build` 和 Vitest，逐步修正。

- 风险：FSM、Stack、Runtime 编排职责混杂。
- 控制：FSM 只处理 Flow 状态推进；Stack 只处理 Flow 嵌套；Runtime 负责编排和持久化；Controller 只做 HTTP 适配。

- 风险：Intento 外部服务不可用。
- 控制：IntentoAdapter 独立，默认测试和本地运行可使用 RuleBased adapter fallback，不阻塞核心引擎。

## 执行里程碑

1. 创建工程配置、环境配置、README 初稿和 operations-log。
2. 实现领域类型、Zod schema、DI Composition Root。
3. 实现 Drizzle schema、Postgres stores、Redis session store。
4. 实现 Flow Loader、Registry、FSM、Transition Evaluator、Flow Stack。
5. 实现 Slot、Intent、Tool、Knowledge、Agent 模块。
6. 实现 RuntimeService 消息处理 Pipeline。
7. 实现 Fastify `/api/chat` 和 server 启动入口。
8. 添加 YAML Flow 示例。
9. 添加 Vitest 单元测试与必要 fake 组件。
10. 执行 `npm install`、`npm run build`、`npm run test:run`，修复所有本地问题。
11. 更新 README 与 operations-log，交付变更摘要。
