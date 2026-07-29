# Plan: convo-admin 管理后台

> 配套设计系统：`DESIGN.md`（design system: convo-admin）
> 范围：工作流引擎管理 + 租户配置。不含客服坐席会话界面、不含访客端 Widget。
> 技术栈：React + Tailwind + shadcn/ui，前端独立工程，通过 Fastify Admin API 对接。

## 1. 目标

为现有 `convo` 工作流引擎提供桌面优先的管理后台，覆盖：

1. Flow DSL 管理：列表、新建、编辑、校验、发布、版本回滚。
2. Intent Adapter 配置：规则 vs Intento HTTP，意图路由表，试运行。
3. Tool 管理：已注册 Tool 列表、自定义 Tool（Zod schema）登记、试运行。
4. LLM Slot Provider 配置：HTTP Provider 端点/模型/超时/Key，试运行槽位提取。
5. Knowledge Provider 配置：Provider 设置，试运行检索。
6. 租户配置：租户列表、每租户的 Flow 覆盖、Adapter 绑定、Provider 绑定、环境变量。
7. 系统/健康：引擎健康与基础运行指标（轻量）。

## 2. 现状盘点

- 后端已有：Fastify（`src/server.ts`）、Runtime/Agent/Flow/FSM/Slot/Intent/Tools/Knowledge/Storage 各层、Drizzle schema（`users` / `conversations` / `conversation_events`）、Flow YAML 加载（`flows/*.yaml`）、ToolRegistry、IntentoAdapter / RuleBasedIntentRecognitionAdapter、HTTP LLM Slot Provider、BullMQ、AI SDK。
- 后端缺失：Admin HTTP API（当前仅 `/health`、`/api/chat`）、配置持久化表（Flow 版本/Tool 注册/Adapter 配置/Provider 配置/租户配置）、鉴权。
- 前端：尚无，需新建独立工程 `admin/`。

## 3. 信息架构（IA）

应用壳：3rem icon rail + 14rem 可折叠 sidebar + rounded work area + CTRL+K command bar。

导航分组：

- **运行态**
  - Overview（健康 + 运行指标 + 最近事件）
  - 会话与事件回放（只读，按租户过滤；本期最小化，仅列表 + 事件流）
- **引擎配置**
  - Flows（列表 / 编辑器 / 版本 / 发布）
  - Intents（路由表 + Adapter 绑定 + 试运行）
  - Tools（列表 / 新建 / schema / 试运行）
  - LLM Slot Provider（配置 / 试运行）
  - Knowledge Provider（配置 / 试运行）
- **租户**
  - 租户列表
  - 租户详情（Flow 覆盖、Adapter 绑定、Provider 绑定、环境变量）
- **系统**
  - 设置（管理员、连接信息黑红显隐、主题为固定中性色不可改）

## 4. 后端 Admin API（新增 `src/admin`）

遵循现有边界：admin 路由只做校验与返回，逻辑下沉到 service。

- `src/admin/http/*` — Fastify 路由模块，prefix `/api/admin`
- `src/admin/service/*` — 配置读写、校验、试运行编排
- 鉴权：首期用静态 admin token（`ADMIN_TOKEN` env），`x-admin-token` header 校验；后续可换 JWT/OAuth。路由统一 preHandler。
- CORS：仅放行 `admin` 前端 origin。

端点（REST，Zod 入参校验）：

| 域 | 方法 | 路径 | 说明 |
|---|---|---|---|
| 健康 | GET | `/api/admin/health` | 聚合 fastify/redis/postgres |
| Flows | GET | `/flows` | 列表（含 published/draft 状态） |
| Flows | POST | `/flows` | 新建草稿 |
| Flows | GET | `/flows/:id` | 详情（含历史版本） |
| Flows | PUT | `/flows/:id` | 保存草稿（不发布） |
| Flows | POST | `/flows/:id/validate` | YAML DSL 校验 |
| Flows | POST | `/flows/:id/publish` | 发布版本，生成版本号 |
| Flows | POST | `/flows/:id/revert` | 回滚到指定版本 |
| Intents | GET/PUT | `/intents/routing` | 意图路由表 |
| Intents | POST | `/intents/recognize` | 试运行意图识别 |
| Tools | GET | `/tools` | 已注册 Tool 列表 |
| Tools | POST | `/tools` | 登记自定义 Tool（schema） |
| Tools | POST | `/tools/:name/test` | 试运行 Tool（强制 dry-run） |
| LLM | GET/PUT | `/providers/llm` | LLM Slot Provider 配置 |
| LLM | POST | `/providers/llm/test` | 试运行槽位提取 |
| Knowledge | GET/PUT | `/providers/knowledge` | Knowledge Provider 配置 |
| Knowledge | POST | `/providers/knowledge/test` | 试运行检索 |
| Tenants | GET | `/tenants` | 租户列表 |
| Tenants | GET/PUT | `/tenants/:id` | 租户配置 |
| Tenants | POST | `/tenants/:id/test` | 针对租户试运行完整管线（recognize→slot→flow→tool，强制 dry-run） |

## 5. 数据层增量（Drizzle schema）

新增表（迁移随阶段生成），均带 `tenantId` 边界：

- `flow_definitions`：id、tenantId、name、currentPublishedVersion、createdAt/updatedAt
- `flow_versions`：id、flowDefinitionId、version、yaml、status(draft/published)、checksum、createdAt
- `tool_definitions`：id、tenantId、name、description、schemaJson、createdAt
- `intent_routing`：id、tenantId、rulesJson、updatedAt
- `provider_configs`：id、tenantId、kind(llm/knowledge/intent)、configJson（敏感字段加密或不回显明文）、updatedAt
- `tenants`：id、name、slug、envJson、createdAt/updatedAt

> 现有 `flows/*.yaml` 视为默认/全局配置，迁移期内随租户初始化导入；发布后的 Flow 以数据库版本为准。

## 6. 前端工程结构（`admin/`）

```
admin/
  package.json (vite + react + ts + tailwind + shadcn/ui)
  tailwind.config.cjs          # 消费 DESIGN.md token
  src/
    styles/tokens.css          # CSS Variables（对齐 DESIGN.md frontmatter）
    main.tsx
    App.tsx                     # 路由 + 应用壳
    shell/                      # IconRail / Sidebar / CommandBar / TenantSwitch
    components/                 # shadcn/ui 基础 + 业务封装
    features/
      flows/                    # 列表 / 编辑器 / 版本 / 发布
      intents/
      tools/
      providers/                # llm / knowledge
      tenants/
      system/
    lib/api.ts                  # fetch 封装 + admin token 注入
    lib/validation.ts            # 复用 zod schema（与后端共享类型）
```

复用策略：zod schema 与类型在 `src/admin/contracts` 统一定义，前端通过路径导入或代码生成共享，避免前后端定义漂移。

## 7. 阶段拆分（Execution）

### Phase E1 — 后端 Admin 基线
1. 新增 `src/admin` 目录骨架与 `/api/admin` prefix + preHandler 鉴权 + CORS。
2. 健康/Overview 端点（聚合 redis/postgres ping）。
3. Drizzle schema 增量 + `db:generate`/`db:migrate`。
4. 契约层 `src/admin/contracts`（zod + 类型导出）。
5. 验证：`npm run build && npm run test:run`，新增 admin 路由集成测试。

### Phase E2 — Flow 管理后端
1. Flow CRUD + 版本表 + 发布/回滚 service。
2. YAML 校验（复用 `src/flow` 加载逻辑做 dry parse）。
3. 将 `flows/*.yaml` 一次性导入默认租户的 published 版本。
4. 端点实现 + 测试。

### Phase E3 — Adapter / Tool / Provider 配置后端
1. Intent routing CRUD + recognize 试运行（复用现有 adapter）。
2. Tool 登记与试运行（复用 ToolRegistry）。
3. LLM / Knowledge Provider 配置 CRUD + test 试运行。
4. 端点实现 + 测试。

### Phase E4 — 租户配置与联动试运行
1. 租户 CRUD + 每租户绑定 Flow/Adapter/Provider。
2. `tenants/:id/test` 端到端试运行。
3. 测试。

### Phase E5 — 前端工程基线
1. `admin/` Vite + React + Tailwind + shadcn/ui 初始化。
2. `tokens.css` 对齐 DESIGN.md，配置 Tailwind semantic colors。
3. 应用壳：IconRail + Sidebar + CommandBar + TenantSwitch + 路由骨架。
4. API 封装 + token 注入 + 错误/空/loading 通用态。

### Phase E6 — 前端引擎配置页
1. Flows：列表 / YAML 编辑器 / 校验面板 / 发布回滚。
2. Intents：路由表编辑 + recognize 试运行。
3. Tools：列表 / 登记 / schema 预览 / 试运行。
4. Providers：LLM / Knowledge 配置（敏感项黑红显隐）+ 试运行。
5. 系统：健康/Overview。

### Phase E7 — 前端租户与系统
1. 租户列表 + 详情配置 + 端到端试运行视图。
2. 系统设置（最小）。

## 8. 验证策略

- 后端：每个阶段补 Vitest（路由集成 + service 单测），门禁 `npm run build && npm run test:run`。
- 前端：`admin/` 增加 `build` 与 `tsc --noEmit`，关键表单/编辑器加 Vitest。
- 端到端：`tenants/:id/test` 作为冒烟通道，手动验证一次完整 recognize→slot→flow→tool。
- 安全：敏感配置不回显明文；admin token 走 env；CORS 收敛。

## 9. 风险与边界

- **配置热更新**：发布后的 Flow/Adapter/Provider 需无需重启生效。落 E2/E3 时评估是否需 FlowRegistry 重建索引接口（可能新增 `/api/admin/registry/reload`）。
- **多租户隔离强度**：首期在 admin 数据层隔离；运行态 `RuntimeService` 的 tenantId 透传已在，需确认 published 版本按 tenantId 读取。
- **敏感字段存储**：Provider Key 存储策略待定（明文加密 / 引用外部 secret store），E3 决策。
- **移动端**：本期桌面优先，不做移动端适配，小屏降级提示。
- **范围控制**：不引入客服坐席会话 UI 与访客 Widget；会话/事件回放仅做只读最小化。

## 10. 交付里程碑

- M1（E1+E2）：后端 Admin 基线 + Flow 管理 API 可用、测试通过。
- M2（E3+E4）：Adapter/Tool/Provider/租户 API 完整、测试通过。
- M3（E5+E6）：前端应用壳 + 引擎配置页可用、`admin` build 通过。
- M4（E7）：租户与系统页完整，端到端冒烟通过。

---

# Plan: 通用指代与商品属性引用

> 范围：在同一租户、同一用户、同一会话内，解析商品、地址、时间、订单、联系人、服务等已出现对象的自然语言指代。
> 不包含：跨会话记忆、跨用户引用、无确认的相对时间运算、让 LLM 直接生成商品价格或稳定实体 ID。

## 1. 背景与目标

当前会话可保存 `session.slots`、`activeFlow.slots` 与 `matched_products`，但没有保存用户实际看到的列表批次、序号、当前焦点、来源或敏感等级。因此下列表达无法稳定处理：

- 商品实体：`第一款`、`第二个`、`这款`、`那个`、`上一个商品`。
- 商品属性：`木制的那款`、`它是什么材质`、`第二款有库存吗`。
- 通用业务对象：`刚才的地址`、`上一个时间`、`那个订单`、`刚才那个服务`。

目标：

1. 将“第一款”绑定到最近一次实际呈现给用户的商品列表，而不是直接读取可被后续搜索覆盖的 `matched_products[0]`。
2. 支持商品实体与商品属性两层引用，商品 ID、价格、库存、上下架状态均以 Catalog 实时查询结果为准。
3. 以统一机制支持地址、时间、订单、联系人、服务及租户自定义对象，不在 `SlotManager` 内持续堆叠特例。
4. 对歧义、安全或过期引用进行澄清或拒绝，不猜测、不越权、不回显高敏感数据。
5. LLM 仅作为自然语言候选识别器，本地规则与会话注册表拥有最终裁决权。

## 2. 方案选择

| 方案 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| 商品/槽位专用补丁 | 在 `matched_products`、`service_address` 等字段上直接增加正则和索引判断 | 初期改动小 | 与商品和固定 slot 强耦合，无法解释批次、焦点、敏感性和歧义，不适合多租户自定义 Flow |
| 会话级 Referent Registry | 将会话内可被引用实体、展示批次、焦点和来源保存为强类型状态，并由独立 Resolver 消解 | 通用、可审计、可控敏感策略，支持商品属性与自定义对象 | 需要扩展 Session schema、注册边界和测试 |
| 全量信息交给 LLM | 将历史、商品、slot 全部放入模型上下文，由模型返回引用结果 | 对自然语言覆盖广 | 成本与上下文膨胀，不可预测，易幻觉或泄露敏感数据，无法直接用于价格/库存等事实 |

决策：采用会话级 Referent Registry。规则解析优先，受控 LLM 候选识别作为后续增强；不采用商品专用补丁或全量 LLM 裁决。

## 3. 核心模型

在 `SessionState` 新增强类型 `referenceState`。`session.slots` 仍只保存 Flow 消费的最终业务值，例如 `product_id`、`service_address`、`expected_visit_time`；`referenceState` 负责实体历史、展示批次、焦点、来源、敏感性与消解语义。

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

生命周期：最多保留 5 个展示批次、每批次 20 个实体、会话总计 50 个实体；超过上限按最近使用淘汰。引用仅限同 tenant、同 user、同 session，旧会话缺少该字段时初始化为空状态。

## 4. 商品实体与属性语义

### 4.1 商品实体引用

- 商品工具返回后，用稳定 `product.id` 注册商品实体。
- 只有列表实际渲染给用户时，创建 `presentationBatch`，列表位置即该批次内序号 `1..N`。
- 商品详情、价格、库存查询成功后，将商品设为会话焦点。
- `第一款`、`第二个` 只能命中最近兼容商品展示批次。
- `这款`、`它`、`那个` 优先命中当前商品焦点；没有唯一焦点时进入澄清。
- 使用引用后的 `product_id` 重新查询 Catalog。历史快照只用于定位，不用于回答价格、库存或上架状态。

### 4.2 商品属性规范

新增 `ProductAttributeSpec`，把无结构 `products.attributes` 转换为可识别、可显示、可筛选的属性语义：

```ts
type ProductAttributeSpec = {
  key: string;
  aliases: string[];
  filterable: boolean;
  displayable: boolean;
  valueType: "text" | "number" | "boolean" | "enum";
};
```

首批内置属性：`material`、`color`、`size`、`width`、`weight`、`capacity`。

支持的语义：

| 用户表达 | 解析行为 |
|---|---|
| `木制的那款` | 在最近商品展示批次中按 `material=木制` 筛选，唯一命中后写入 `product_id` |
| `第二款是什么材质` | 先按序号得到商品，再读取 `material` |
| `这款有库存吗` | 从焦点获取商品 ID，并重新查询 Catalog 库存 |
| `和木制那款一样的还有吗` | 解析被指代商品及其材质，再将材质作为目录筛选条件 |

属性匹配只在最近展示批次或当前焦点范围中进行，不在全商品库中猜测“木制的那款”。

## 5. 模块与接入点

| 目标 | 计划位置 | 职责 |
|---|---|---|
| 引用类型与 schema | `src/reference/reference-types.ts` | `ReferenceState`、实体、批次、解析结果的类型与 Zod schema |
| 注册器 | `src/reference/reference-registrar.ts` | 从用户 slot、工具结果、实际呈现列表登记实体与焦点 |
| 解析器 | `src/reference/reference-resolver.ts` | 解析序号、焦点、属性和相对指代，返回唯一/歧义/未命中/拒绝 |
| 策略 | `src/reference/reference-policy.ts` | tenant/user/session 作用域、敏感等级、过期与回显规则 |
| slot 映射 | `src/reference/slot-reference-spec.ts` | 声明 `product_id`、地址、时间、订单等 slot 对应实体种类 |
| 会话状态 | `src/runtime/runtime-context.ts` | 在 `SessionState` 中引入 `referenceState` 并初始化 |
| Agent 接入 | `src/runtime/runtime.service.ts` | 显式 slot 抽取后、`agent.decide()` 前执行解析 |
| 工具结果边界 | `src/runtime/tool-loop.ts`、`src/runtime/state-tracker.ts` | 记录查询结果与稳定 ID，维持 `product_id`/`matched_products` 兼容映射 |
| 展示边界 | `src/runtime/response-renderer.ts` 或专用呈现层 | 仅在真实回复含列表时登记展示批次与序号 |
| 审计 | `src/types/events.ts`、`src/runtime/event-recorder.ts` | 记录注册、成功消解、歧义和安全拒绝，禁止写入敏感原文 |

运行时顺序：

```text
状态更新与显式 slot 抽取
  -> 登记本轮用户实体
  -> ReferenceResolver 根据当前消息、当前 Flow、缺失 slot 与引用状态消解
  -> 唯一命中时写入目标 slot
  -> 歧义时返回澄清决策
  -> Agent 决策 / Flow / Tool
  -> Tool 结果与实际列表回复登记引用实体和展示批次
  -> 保存 Session
```

`SlotManager` 保持当前纯文本抽取职责。通用引用不能直接塞进该模块，以免破坏地址、联系方式等已有敏感信息抽取约束。

## 6. 解析规则与安全策略

消解优先级：

1. 显式稳定 ID：商品 ID、订单号、SKU ID。
2. 显式名称或属性：商品名称、`木制的`、`6.8mm 的`。
3. 序号引用：`第一款`、`第 2 个`、`第三项`。
4. 焦点引用：`这款`、`这个`、`它`、`那个`。
5. 相对引用：`上一个`、`刚才的`、`前面那个`。
6. 无法唯一命中：澄清，不调用工具、不写 slot。

slot 与实体类型初始映射：

| Slot | 实体类型 | 规则 |
|---|---|---|
| `product_id` | `product` | 保存稳定 Catalog ID |
| `sku_id` | `sku` | 绑定所属商品 |
| `service_address` | `address` | 高敏感，只能在授权 Flow 内同会话复用 |
| `expected_visit_time` | `time` | 第一阶段仅复用，不做时间运算 |
| `orderId` | `order` | 必须重新做租户范围校验 |
| `contact_info` | `contact` | 高敏感，默认不回显 |
| `service_need` | `service` | 支持“刚才那个服务” |

高敏感实体规则：

- 不跨 tenant、user、session 使用。
- 可以在已授权 Flow 中复用，默认禁止在自然语言回复中回显完整地址、联系方式。
- 不发送给外部 LLM。
- 审计只记录实体 ID、类型和脱敏展示，不重复记录原始敏感文本。

## 7. LLM 辅助策略

规则优先。规则无法唯一解析低敏感表达时，才调用 LLM，并且只传递裁剪、脱敏后的候选摘要，最多最近 5 个同类实体：

```json
{
  "text": "木制的那款多少钱",
  "candidates": [
    {
      "id": "product:standard",
      "name": "智能戒指标准款",
      "attributes": { "material": "钛合金", "width": "8mm" }
    },
    {
      "id": "product:narrow",
      "name": "智能戒指窄边款",
      "attributes": { "material": "木制", "width": "6.8mm" }
    }
  ]
}
```

LLM 只能返回候选实体 ID、属性 key 和置信度。本地解析器必须再验证：

1. 候选实体属于当前 tenant、user、session。
2. 商品候选属于当前焦点或允许的展示批次。
3. 属性真实存在且允许读取。
4. 候选不是高敏感实体的原文回显请求。

验证失败时澄清或拒绝，不能让 LLM 直接生成 `product_id`、价格、库存、订单状态等业务事实。

## 8. 分阶段实施

### Phase R0 - 基线与兼容

1. 为 `matched_products`、`product_id`、地址、时间建立当前行为测试。
2. 确认工具 output mapping 与 Redis Session 序列化行为。
3. 确认多商品价格查询的安全降级行为。

### Phase R1 - 引用状态与注册

1. 增加 `referenceState` schema、默认值和 Redis round-trip。
2. 增加实体、批次、焦点的容量与淘汰策略。
3. 从商品工具结果、用户明确 slot 更新登记实体。
4. 保持 `matched_products` 与现有 Flow 映射兼容。

### Phase R2 - 商品序号与焦点

1. 仅在列表真实展示后注册商品展示批次。
2. 支持 `第一款`、`第二个`、`这款`、`上一个商品`。
3. 唯一命中后写入 `product_id`，复用现有详情、价格、库存工具。
4. 越界、多批次或无焦点时进行澄清。

### Phase R3 - 商品属性引用

1. 引入 `ProductAttributeSpec` 与首批属性别名。
2. 支持 `木制的那款`、`第二款是什么材质`、`这款有库存吗`。
3. 对属性筛选结果执行唯一性检查，不唯一时返回候选澄清。
4. 对价格、库存和上下架状态一律重新查询 Catalog。

### Phase R4 - 通用业务对象引用

1. 接入地址、时间、订单、联系人、服务等 slot 映射。
2. 支持“复用刚才地址/时间/订单”，不支持时间算术。
3. 实施敏感实体复用与禁止回显策略。

### Phase R5 - 受控 LLM 与可观测性

1. 接入低敏感候选摘要的 LLM 消解。
2. 增加 `reference_registered`、`reference_resolved`、`reference_ambiguous`、`reference_blocked` 事件。
3. 增加成功率、澄清率、错误候选拒绝率和敏感引用拒绝率指标。

### Phase R6 - 并发与生命周期强化

1. 评估并将 session lock 下沉到 `RuntimeService`，或引入 Redis CAS/version。
2. 完成引用状态 TTL、淘汰、商品下架和实体版本变化测试。
3. 增加同 session 并发消息不覆盖引用状态的测试。

## 9. 验证策略

新增测试文件：

- `test/reference-resolver.test.ts`
- `test/reference-registrar.test.ts`
- `test/reference-policy.test.ts`
- `test/reference-runtime.integration.test.ts`

核心用例：

1. 展示 `[A, B]` 后，“第二个多少钱”解析至 B 的 `product_id`。
2. 展示 `[A, B]` 后，“第三个”进入澄清，不执行价格工具。
3. 展示 `[A, B]` 后又展示 `[C, D]`，“第一个”必须指向 C。
4. 查询 A 的详情后，“这款是什么材质”读取 A 的 `material`。
5. 展示金属和木制商品后，“木制的那款”唯一命中对应商品。
6. “那个”同时可能指商品、地址、时间时必须澄清。
7. 地址只能在同会话的授权 Flow 内复用，回复不得完整回显地址。
8. 已下架商品的历史引用重新查询 Catalog 时安全失败。
9. Flow 中断和恢复后，展示批次与商品焦点仍保留在会话级状态。
10. Redis round-trip、TTL、淘汰和跨 tenant 隔离正确。
11. LLM 返回跨 tenant、不在展示批次或不存在的候选 ID 时被本地拒绝。
12. 并发同 session 消息不会丢失引用状态。

每阶段最低验证命令：

```bash
pnpm build
pnpm test:run
git diff --check
```

## 10. 风险与边界

- 商品展示序号必须绑定“实际呈现”而不是工具临时结果，否则新搜索会造成引用漂移。
- `session.slots` 只适合最终业务值，不能替代实体历史、批次、来源与敏感策略。
- 商品价格、库存、上架状态始终重新查 Catalog，引用快照不能作为实时事实。
- 高敏感对象不进入外部 LLM 上下文，且默认不在回复中回显。
- 相对时间运算需时区、解析基准、精度与确认状态，单独作为后续能力实现。
- `/api/chat` 当前直接进入 Runtime，需在 R6 前评估并发写覆盖风险。
