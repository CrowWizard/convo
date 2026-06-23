# Conversational Workflow Engine

生产级 TypeScript Conversational Workflow Engine，基于 Node.js 22+、ESM、Fastify、Redis、PostgreSQL、Drizzle ORM、Zod、Vitest 和 YAML Flow DSL 构建。

## 架构

```text
Channel/API -> RuntimeService -> AgentRuntime -> AgentPlan
                 |               |              |
                 |               |              +-> IntentRecognitionAdapter
                 |               |              +-> SlotExtractor/SlotValidator
                 |               |              +-> FlowRegistry
                 |               |
                 |               +-> FsmEngine/FlowStack/ToolExecutor/KnowledgeProvider
                 +--------------------------------------------------------------> Redis Session + PostgreSQL Event Store
```

核心边界：

- `src/api`：Fastify 协议适配，只负责请求校验和响应返回。
- `src/runtime`：上下文加载、执行 `AgentPlan`、事件记录、Session 持久化。
- `src/agent`：统一决策层，负责 active flow 判断、slot 提取决策、intent routing、中断决策和 Knowledge fallback 决策。
- `src/flow`：YAML Flow 加载与注册索引。
- `src/fsm`：纯 FSM 状态推进，不访问 HTTP、Redis 或 PostgreSQL。
- `src/stack`：中断流程压栈和恢复。
- `src/slot`：槽位提取、合并、校验和缺失槽位提示。
- `src/intent`：意图识别接口、本地规则 fallback、Intento HTTP Adapter。
- `src/tools`：工具注册、Zod 入参校验、工具执行。
- `src/knowledge`：知识检索接口与内存实现。
- `src/storage`：Redis Session Store 与 PostgreSQL Store。
- `src/db`：Drizzle 连接与 schema。

## 环境变量

复制 `.env.example` 并按实际环境配置：

```bash
PORT=3000
DATABASE_URL=postgres://postgres:postgres@localhost:5432/convo
REDIS_URL=redis://localhost:6379
INTENTO_ENDPOINT=
INTENTO_API_KEY=
FLOW_DIRECTORY=flows
LLM_PROVIDER=none
LLM_ENDPOINT=
LLM_API_KEY=
LLM_MODEL=
LLM_TIMEOUT_MS=10000
```

`INTENTO_ENDPOINT` 留空时使用 `RuleBasedIntentRecognitionAdapter`，便于本地验证。
`LLM_PROVIDER=none` 时仅使用规则槽位提取；设置为 `http` 且提供 `LLM_ENDPOINT` 后启用通用 HTTP LLM 槽位提取。

## 安装与运行

```bash
npm install
npm run build
npm run test:run
npm run dev
```

生产运行：

```bash
npm run build
npm start
```

健康检查：

```bash
curl http://localhost:3000/health
```

聊天 API：

```bash
curl -X POST http://localhost:3000/api/chat \
  -H 'content-type: application/json' \
  -d '{"userId":"u1","sessionId":"s1","tenantId":"t1","channel":"web","message":"我要退货"}'
```

## Drizzle 迁移

生成迁移：

```bash
npm run db:generate
```

执行迁移：

```bash
npm run db:migrate
```

Schema 包含 `users`、`conversations`、`conversation_events`，事件类型覆盖消息接收、意图识别、流程启动/中断/恢复、槽位更新、状态迁移、工具调用和流程完成。

## Flow DSL

Flow 文件位于 `flows/*.yaml`，示例：

```yaml
name: query_shipping
intent: query_shipping
initial_state: collect_order
states:
  collect_order:
    slot: orderId
    prompt: 请提供需要查询物流的订单号。
    next: query_shipping
  query_shipping:
    tool:
      name: queryShipping
      input:
        orderId: "$slots.orderId"
    next: done
  done:
    terminal: true
    prompt: 物流信息已查询完成，请查看当前订单状态。
```

支持字段：`name`、`intent`、`initial_state`、`states`、`slot`、`prompt`、`next`、`transitions`、`tool`、`terminal`。

## 扩展 Tool

实现 `Tool<TInput>` 并注册到 `ToolRegistry`：

```ts
import { z } from "zod";

const schema = z.object({ orderId: z.string().min(1) });

toolRegistry.register({
  name: "customTool",
  description: "业务工具。",
  schema,
  execute: async (input) => ({ ok: true, orderId: input.orderId })
});
```

工具输入统一由 Zod 校验，执行结果写入 `context.temp.toolResults`。

## 扩展 Intent Adapter

实现 `IntentRecognitionAdapter`：

```ts
export class CustomIntentAdapter implements IntentRecognitionAdapter {
  async recognize(text: string) {
    return text.includes("物流") ? { intent: "query_shipping", confidence: 0.9 } : undefined;
  }
}
```

当前内置 `RuleBasedIntentRecognitionAdapter` 和 `IntentoAdapter`。`IntentoAdapter` 仅通过 HTTP 调用外部服务，不绑定 SDK。

## 配置 LLM Slot Provider

当前 LLM 只用于 Slot Extraction，不直接接管 Agent 决策，也不绑定任何具体模型 SDK。

启用通用 HTTP Provider：

```env
LLM_PROVIDER=http
LLM_ENDPOINT=https://your-llm-gateway.example.com/slots
LLM_API_KEY=your-token
LLM_MODEL=your-model-name
LLM_TIMEOUT_MS=10000
```

Runtime 会向 `LLM_ENDPOINT` 发送：

```json
{
  "task": "slot_extraction",
  "text": "用户原始输入",
  "requiredSlots": ["orderId", "email"],
  "model": "your-model-name",
  "outputSchema": {
    "slots": {
      "orderId": "unknown",
      "email": "unknown"
    }
  }
}
```

Provider 可以返回：

```json
{
  "slots": {
    "orderId": "AB-12345",
    "email": "user@example.com"
  }
}
```

也可以直接返回槽位对象：

```json
{
  "orderId": "AB-12345",
  "email": "user@example.com"
}
```

请求失败、超时、非 2xx 或响应结构不合法时，LLM 提取会降级为空结果，规则提取和 Agent 流程不会被外部服务阻断。

## 扩展 Knowledge Provider

实现 `KnowledgeProvider.search(query, context)` 返回 `KnowledgeResult[]`。Agent 决定是否发起 `call_knowledge`，Runtime 只执行该决策，后续可替换为向量数据库、全文检索或企业知识库。

## 测试覆盖

当前 Vitest 覆盖：

- FSM start、advance、branch、terminal、getCurrentState。
- Flow Stack push、pop、activeFlow、resumePreviousFlow。
- return flow 被 shipping flow 中断并恢复，且中断前保存当前 Flow slot，并给目标 Flow 继承当前消息抽取到的可用 slot。
- orderId、email、phone、amount 提取与校验失败。
- 机会式多槽位填充：当前 Flow 缺失 slot 会被全量提取，用户不按顺序回答时也会保存可用属性。
- RuleBased intent routing 与未知 intent fallback。
- Tool schema 校验、成功执行、未知工具错误。
- SessionStore 序列化、反序列化、删除契约。
- KnowledgeProvider 排序与空结果。
- AgentRuntime `AgentPlan`、start_flow、update_slots、interrupt_flow、clear_active_flow、continue_flow、reply 决策。
- RuntimeService 端到端消息管线与事件写入。

## 本地验证结果

已通过：

```bash
npm run build
npm run test:run
```
