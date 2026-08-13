# 通用指代与商品属性引用计划

> 状态：已完成并归档（2026-08-14）。

## 目标

在同一租户、同一用户、同一会话内解析已出现对象的自然语言指代，覆盖商品、商品属性、地址、时间、订单、联系人、服务和租户自定义对象。

支持：`第一款`、`第二个`、`这款`、`那个`、`木制的那款`、`它是什么材质`、`刚才的地址`、`上一个时间`。

不包含跨会话记忆、跨用户引用、未确认的相对时间运算，以及让 LLM 直接生成商品价格、库存或稳定实体 ID。

## 方案

采用会话级 Referent Registry，而不是在 `matched_products` 或固定 slot 上持续增加特例。

| 方案 | 结论 |
|---|---|
| 商品/槽位专用补丁 | 不采用。实现快，但无法表达展示批次、焦点、来源、敏感性和歧义。 |
| 会话级 Referent Registry | 采用。通用、可审计、可做安全控制，适配商品属性与自定义 Flow。 |
| 全量上下文交给 LLM | 不采用为主路径。LLM 仅作受控候选识别，不能直接裁决实体或业务事实。 |

## 状态模型

在 `SessionState` 新增 `referenceState`。现有 `session.slots` 继续保存 Flow 消费的最终值，例如 `product_id`、`service_address`、`expected_visit_time`；引用状态保存历史、展示批次、焦点和来源。

```ts
type ReferenceState = {
  version: 1;
  sequence: number;
  entities: ReferenceEntity[];
  presentationBatches: ReferencePresentationBatch[];
  focus?: ReferencePointer;
};

type ReferenceEntity = {
  id: string;
  kind: "product" | "sku" | "address" | "time" | "order" | "contact" | "service" | "custom";
  stableKey?: string;
  display: string;
  attributes?: Record<string, unknown>;
  source: {
    origin: "user" | "tool" | "reply" | "flow";
    toolName?: string;
    slotName?: string;
    flowName?: string;
    turnId?: string;
  };
  sensitivity: "low" | "medium" | "high";
  createdAt: string;
  lastMentionedAt: string;
};

type ReferencePresentationBatch = {
  id: string;
  kind: "product" | "custom";
  entityIds: string[];
  createdAt: string;
};
```

生命周期：最多 5 个展示批次，每批次 20 个实体，会话总计 50 个实体，按最近使用淘汰。仅限同 tenant、同 user、同 session；旧会话缺失状态时初始化为空。

## 商品与属性

商品工具返回后，以稳定 `product.id` 登记实体。只有商品列表实际渲染给用户时才创建展示批次，批次内的位置就是“第一款、第二款”的序号。商品详情、价格或库存查询成功后将商品设为焦点。

历史引用快照只负责定位。价格、库存、上下架状态必须用 `product_id` 重新查询 Catalog。

新增属性规范：

```ts
type ProductAttributeSpec = {
  key: string;
  aliases: string[];
  filterable: boolean;
  displayable: boolean;
  valueType: "text" | "number" | "boolean" | "enum";
};
```

首批属性：`material`、`color`、`size`、`width`、`weight`、`capacity`。

| 表达 | 处理 |
|---|---|
| `木制的那款` | 在最近商品展示批次中按 `material=木制` 筛选，唯一命中后写入 `product_id`。 |
| `第二款是什么材质` | 先解析序号，再读取该商品的 `material`。 |
| `这款有库存吗` | 使用焦点商品 ID，重新查询 Catalog。 |
| `和木制那款一样的还有吗` | 解析商品与材质，将材质作为受限目录筛选条件。 |

属性筛选范围限于最近展示批次或当前焦点，不在全商品库猜测。

## 模块与运行时接入

| 模块 | 路径 | 职责 |
|---|---|---|
| 引用类型与 schema | `src/reference/reference-types.ts` | 引用状态、实体、批次与解析结果。 |
| 注册器 | `src/reference/reference-registrar.ts` | 从用户 slot、工具结果与实际回复登记实体。 |
| 解析器 | `src/reference/reference-resolver.ts` | 序号、焦点、属性和相对指代解析。 |
| 策略 | `src/reference/reference-policy.ts` | 作用域、敏感数据、过期与回显规则。 |
| slot 映射 | `src/reference/slot-reference-spec.ts` | slot 与实体类型映射。 |
| 会话状态 | `src/runtime/runtime-context.ts` | `referenceState` 初始化与序列化。 |
| 运行时接入 | `src/runtime/runtime.service.ts` | 在显式 slot 抽取后、`agent.decide()` 前解析。 |
| 工具边界 | `src/runtime/tool-loop.ts`、`src/runtime/state-tracker.ts` | 从工具结果登记稳定实体。 |
| 展示边界 | `src/runtime/response-renderer.ts` 或专用呈现层 | 列表真正显示后登记批次和序号。 |
| 审计 | `src/types/events.ts`、`src/runtime/event-recorder.ts` | 记录引用注册、消解、歧义和拒绝。 |

运行时顺序：

```text
显式 slot 抽取
  -> 登记本轮用户实体
  -> ReferenceResolver 消解当前消息
  -> 唯一命中写入目标 slot
  -> 歧义生成澄清决策
  -> Agent / Flow / Tool
  -> 工具结果与实际呈现列表登记实体、批次、焦点
  -> 保存 Session
```

`SlotManager` 保持纯文本抽取职责，避免破坏地址和联系方式的敏感信息抽取限制。

## 消解规则与安全

消解优先级：

1. 显式稳定 ID：商品 ID、订单号、SKU ID。
2. 显式名称或属性：商品名称、`木制的`、`6.8mm 的`。
3. 序号：`第一款`、`第 2 个`、`第三项`。
4. 焦点：`这款`、`这个`、`它`、`那个`。
5. 相对引用：`上一个`、`刚才的`、`前面那个`。
6. 无法唯一命中：澄清，不调用工具、不写 slot。

初始 slot 映射：

| Slot | 引用类型 | 限制 |
|---|---|---|
| `product_id` | `product` | 稳定 Catalog ID。 |
| `sku_id` | `sku` | 绑定所属商品。 |
| `service_address` | `address` | 高敏感，仅授权 Flow 内同会话复用。 |
| `expected_visit_time` | `time` | 第一阶段只复用，不做时间算术。 |
| `orderId` | `order` | 执行前重新做 tenant 范围校验。 |
| `contact_info` | `contact` | 高敏感，默认不回显。 |
| `service_need` | `service` | 支持“刚才那个服务”。 |

高敏感引用不跨 tenant、user、session；可以在授权 Flow 内复用，默认不回显完整地址或联系方式，不发给外部 LLM，审计中只保留实体 ID、类型和脱敏展示。

## LLM 策略

规则优先。仅在低敏感表达无法唯一解析时，将最多最近 5 个脱敏候选交给 LLM。

LLM 只允许输出候选 `entityId`、`attributeKey` 和置信度；本地解析器必须验证候选属于当前 tenant、user、session，且商品位于当前焦点或有效展示批次、属性真实且可读取。验证失败则澄清或拒绝。

禁止让 LLM 直接产生 `product_id`、价格、库存、订单状态和任何敏感原文。

## 阶段计划

### R0：基线与兼容

1. 为 `matched_products`、`product_id`、地址和时间固化现有行为测试。
2. 确认工具 output mapping、Redis Session 序列化和多商品价格查询的安全降级行为。

### R1：引用状态与注册

1. 增加 `referenceState` schema、默认值与 Redis round-trip。
2. 实现实体、批次、焦点的容量与淘汰策略。
3. 从商品工具结果、用户显式 slot 更新登记实体。
4. 保持 `matched_products` 与当前 Flow 映射兼容。

### R2：商品序号与焦点

1. 仅在列表真实展示后注册商品批次。
2. 支持 `第一款`、`第二个`、`这款`、`上一个商品`。
3. 唯一命中后写入 `product_id`，复用现有详情、价格和库存工具。
4. 越界、多批次或无焦点时澄清。

### R3：商品属性引用

1. 引入 `ProductAttributeSpec` 与首批属性别名。
2. 支持 `木制的那款`、`第二款是什么材质`、`这款有库存吗`。
3. 属性筛选非唯一时提供澄清。
4. 价格、库存与上下架状态始终重新查询 Catalog。

### R4：通用业务对象引用

1. 接入地址、时间、订单、联系人、服务等 slot 映射。
2. 支持复用刚才的地址、时间或订单，不支持时间算术。
3. 实施敏感实体复用和禁止回显策略。

### R5：受控 LLM 与可观测性

1. 接入低敏感候选摘要的 LLM 消解。
2. 新增 `reference_registered`、`reference_resolved`、`reference_ambiguous`、`reference_blocked` 事件。
3. 增加成功率、澄清率、候选拒绝率和敏感引用拒绝率指标。

### R6：并发与生命周期强化

1. 将 session lock 下沉至 `RuntimeService`，或引入 Redis CAS/version。
2. 补齐 TTL、淘汰、商品下架和实体版本变化测试。
3. 验证同 session 并发消息不覆盖引用状态。

## 验证

新增：

- `test/reference-resolver.test.ts`
- `test/reference-registrar.test.ts`
- `test/reference-policy.test.ts`
- `test/reference-runtime.integration.test.ts`

核心回归：

1. 展示 `[A, B]` 后，“第二个多少钱”解析至 B 的 `product_id`。
2. “第三个”进入澄清，不执行价格工具。
3. 新展示 `[C, D]` 后，“第一个”解析为 C。
4. 查询 A 详情后，“这款是什么材质”读取 A 的 `material`。
5. 金属、木制商品同时展示后，“木制的那款”唯一命中。
6. 商品、地址、时间均可指代时，“那个”必须澄清。
7. 地址只能在同会话授权 Flow 内复用，回复不回显完整地址。
8. 已下架商品的历史引用重新查 Catalog 后安全失败。
9. Flow 中断恢复后，展示批次和焦点仍保留。
10. Redis round-trip、淘汰和跨 tenant 隔离正确。
11. LLM 返回跨 tenant、不在展示批次或不存在的 ID 时被拒绝。
12. 并发消息不丢失引用状态。

每阶段验证：

```bash
pnpm build
pnpm test:run
git diff --check
```

## 风险

- 展示序号必须绑定真实回复，不能绑定工具临时结果，否则新搜索会造成引用漂移。
- `session.slots` 不替代实体历史、批次、来源和敏感策略。
- 高敏感对象不进入外部 LLM 上下文，默认不在回复中回显。
- 相对时间运算需要时区、解析基准、精度和确认状态，另行设计。
- `/api/chat` 直连 Runtime，R6 前需评估并发覆盖风险。
