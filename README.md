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
CONVERSATION_SKILL_DIRECTORY=conversation-skills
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

## Conversation Skills

线上对话策略位于 `conversation-skills/*.yaml`，服务启动时通过 `CONVERSATION_SKILL_DIRECTORY`
一次性加载并使用 Zod 校验。`skills/*/SKILL.md` 是方法论资料，不会被业务 Runtime 自动加载。

通用代码只定义来源协议和决策不变量，不保存商户价格、折扣阈值、起订量、赠品或行业规则。商户差异来自：

- 商品和 SKU：当前租户 Catalog 中的有效标价事实。
- 动态报价或优惠：租户 HTTP Tool 的显式 `evidenceMapping`。
- 条件评估：租户设置指定的目标 Intent，由该租户已发布 Flow/FSM 收集条件并调用 Tool。
- 人工确认：租户策略选择 `human_only`，或证据冲突时进入 pending handoff。

### 租户 Skill 策略

租户 `settings.conversationSkillPolicies` 使用以下结构：

```json
{
  "priceNegotiation": {
    "strategy": "tool_authority",
    "targetIntent": "merchant_price_authority",
    "alternativeIntent": "merchant_price_alternative",
    "subjectKeySlot": "product_id",
    "requiredSubject": true,
    "resetAfterMinutes": 30
  },
  "trustBuilding": {
    "productIdSlot": "product_id",
    "evidence": [
      {
        "id": "after-sales-v1",
        "category": "after_sales",
        "claim": "按商户已发布售后政策处理",
        "productIds": [],
        "sourceId": "merchant-policy",
        "status": "approved",
        "verifiedAt": "2026-07-10T00:00:00.000Z",
        "validUntil": "2027-07-10T00:00:00.000Z"
      }
    ]
  }
}
```

`priceNegotiation.strategy` 支持：

- `listed_price_only`：只允许使用 Catalog 标价，不推导最低价或优惠。
- `fixed_price`：按商户配置守价，不自动调用 Tool。
- `tool_authority`：通过 `targetIntent` 启动租户价格权限 Flow。
- `business_evaluation`：通过 `targetIntent` 启动租户条件评估 Flow。
- `human_only`：直接进入人工确认状态。

`targetIntent` 只负责寻找当前租户已发布 Flow；Skill 不直接调用 Tool。商品已知与否由 `subjectKeySlot`
指定，核心代码不假定商户使用 `product_id`、`sku_id` 或其他字段。

### 租户 Tool 证据映射

租户 HTTP Tool 可在 `inputSchema.runtime.evidenceMapping` 显式声明输出含义：

```json
{
  "type": "http",
  "endpoint": "https://merchant.example/quote",
  "evidenceMapping": {
    "claim": "customer_quote",
    "status": "authoritative",
    "amountField": "quote.amount",
    "currencyField": "quote.currency",
    "validUntilField": "quote.validUntil",
    "sourceIdField": "quote.id",
    "productIdInputField": "productId",
    "skuIdInputField": "skuId",
    "subjectKeyInputField": "productId"
  }
}
```

未配置 `evidenceMapping` 时，Tool 返回的 `amount`、`total` 或 `price` 只是原始数据，不会被通用代码自动解释为
人民币、最终报价或优惠。显式 `reply` / `replyField` 仍作为旧 Flow 兼容路径，但不会升级为权威商业证据。

### Flow 工具约束

Flow tool state 可选配置：

```yaml
policy:
  skillIds:
    - price-negotiation
  allowedTools:
    - merchantQuoteTool
  commercialClaim: customer_quote
```

只要 Tool state 配置了 `policy`，就必须显式配置 `allowedTools` 且包含实际 `tool.name`；否则 Flow
加载或发布校验失败。Tool 仍需通过当前租户状态和 `ToolPolicy`，Supporting Skill 不能授予 Tool 权限。
显式 `allowedTools: []` 表示禁止全部 Tool。旧 Flow
没有 `policy` 时只允许当前 state 自己声明的 `tool.name`，保持兼容。

声明 `commercialClaim` 的新版商业 Flow 必须同时声明 `subjectKeySlot`，并会忽略 Tool 自带的自由文本
价格 `reply`，只从本轮有效 `CommercialEvidence` 解析回复；没有证据、证据过期、对象不匹配或冲突时
安全降级或写入 pending handoff。仓库中的 `query_product_price` 是可发布模板，使用 `searchProducts`
将客户商品名称或规格解析为唯一商品并消费 Catalog 标价证据；Store-backed 生产环境不会自动发布本地 YAML，
每个租户必须显式发布该 Flow 及对应 Intent，或发布符合相同契约的自定义 Flow。SKU 当前价格必须绑定
`skuId`。
未声明 `commercialClaim` 的旧 Flow 继续走 legacy reply 兼容路径，并在事件中标记
`legacyToolReplyUsed=true`，应由商户逐步迁移。

### 商业证据 Key

`CommercialEvidence` 的关键字段：

- `claim`：`listed_price`、`current_sku_price`、`customer_quote`、`discount_eligibility`、
  `discount_offer`、`availability`。
- `subject.tenantId`：证据所属租户，必须与当前会话一致。
- `subject.subjectKey`：商品、SKU 或报价对象的稳定标识。
- `classification`：`catalog_sku_fact`、`catalog_product_fact`、`tenant_tool_result`、
  `evaluation_required`、`human_required`。
- `status`：`authoritative`、`approved`、`pending`、`unavailable`。
- `value.amount/currency/text`：字符串事实，不使用浮点数计算；`customer_quote` 和 `discount_offer`
  必须使用 `amount + currency`，禁止自由文本，`current_sku_price` 必须绑定 `skuId`。
- `source.sourceId/toolName`：来源追踪。
- `observedAt/validUntil`：观察时间和可选有效期。

商品标价不会被提升为客户报价或折扣；过期、跨租户、对象不匹配的证据不能直接回答；同等级证据冲突时
进入人工确认。

### 会话状态 Key

持久化状态位于：

```text
session.policyState.skills.priceNegotiation.requestCount
session.policyState.skills.priceNegotiation.subjectKey
session.policyState.skills.priceNegotiation.lastRequestAt
session.policyState.skills.priceNegotiation.lastAction
session.policyState.skills.priceNegotiation.lastOutcome
session.policyState.skills.empathy.lastUsedAt
session.policyState.handoff.status
session.policyState.handoff.reason
session.policyState.handoff.requestedAt
```

`handoff.status=pending` 表示系统已记录人工处理需求，不表示已经分配到具体客服；当前版本没有实现外部工单
或人工队列。商品/SKU subject 变化、策略超时或前一轮已进入 pending handoff 时，议价计数重置。完整
Tool 结果和商业证据只存于单轮
`context.temp`，不会作为长期价格真相写入 Session。

### 组合与回复规则

- 最多一个 Primary Skill 决定业务 Action。
- 价格 Primary 和明确 Trust 事实问题优先于宽泛普通 Intent；活跃 Flow 中可回复当前问题或通过目标 Intent
  使用现有 `interrupt_flow`，原 Flow 仍可恢复。
- Empathy 单独命中不会抢占普通或活跃 Flow，只作为 Supporting 表达约束。
- Supporting Skill 只能增加约束和表达，不得改变主 Action 或增加第二个问题。
- Trust 明确事实问题优先直接回答或明确无证据，不被 Empathy 改成泛化追问。
- Empathy 十分钟内默认抑制重复前缀。
- `requestCount` 包含首轮，值为 `3` 表示当前消息是第三次价格请求。
- Skill 确定性回复每轮最多一个问题、最多两句话；已有问题时不会追加客户姓氏问题。
- 回复不得暴露 Skill、Action、评分或内部推理。
- 缺少业务数据时禁止推测价格、优惠、库存、资质或保证。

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
