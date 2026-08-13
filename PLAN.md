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
