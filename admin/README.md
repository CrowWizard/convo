# convo-admin

convo 工作流引擎的桌面优先管理后台。对应 `PLAN.md` §3/§6 与 Phase E5–E7，消费 `DESIGN.md` 设计系统。

> 范围：工作流引擎管理 + 租户配置。不含客服坐席会话界面、不含访客端 Widget。

## 技术栈

- Vite 5 + React 18 + TypeScript（strict）
- Tailwind CSS v4（CSS-first，`@theme inline` 映射 token）
- shadcn 风格基础组件（按 `DESIGN.md` §5 词表手写，复用语义 token）
- lucide-react 图标
- react-router-dom v6 路由
- zod 契约（前端镜像后端 `src/admin/contracts`，避免类型漂移）

## 目录结构

```
admin/
  src/
    styles/            # tokens.css (DESIGN.md frontmatter) + global.css (Tailwind v4 映射)
    lib/               # cn / api (admin token 注入 + zod 校验) / contracts / endpoints / hooks
    shell/             # AppShell / IconRail / Sidebar / CommandBar / TenantSwitch / navigation
    components/ui/     # button card input badge table dialog select tooltip misc
    components/        # state-view / page / secret-field / test-result
    features/
      overview/        # 健康 + 运行指标 + 最近事件
      conversations/   # 只读会话列表 + 事件回放
      flows/           # 列表 / YAML 编辑 / 校验 / 发布 / 回滚
      intents/         # 路由表 + Intento 配置 + 试运行识别
      tools/           # 列表 / 登记 / schema 预览 / dry-run
      providers/       # llm / knowledge 配置 + 试运行（敏感项黑红显隐）
      tenants/         # 列表 / 详情 / 端到端试运行
      system/          # 设置（admin token / 连接信息 / 主题）
    App.tsx  main.tsx
```

## 运行

```bash
pnpm --filter convo-admin dev      # http://localhost:5174 ，/api 代理到 :3000
pnpm --filter convo-admin typecheck
pnpm --filter convo-admin build
```

首次打开请到「系统 · 设置」填入 `ADMIN_TOKEN`（前端会写入 `x-admin-token` 请求头，仅存于 localStorage）。

## 状态流与接口依赖

- 所有请求经过 `src/lib/api.ts`：统一 `/api/admin` 前缀、`x-admin-token` 注入、zod 响应校验，结构不符抛 `AdminApiError`。
- `useAsync` / `useMutation` 提供 loading / empty / error / submitting 生命周期；`AsyncBoundary` 统一渲染状态表面。
- `TenantSwitch` 只切换数据上下文（写入 localStorage），不切换主题色（DESIGN.md 所述 Tenant Boundary Rule）。

## 与后端 Admin API 的关系

前端按 `PLAN.md` §4 端点契约编码（`src/lib/endpoints.ts`）。后端 `src/admin` 的 Phase E1–E4 尚未实现时，相应页面会进入错误态；前端开发期可用 `.catch(() => [])` 降级到空态。

## 验证建议

- `tsc --noEmit` + `vite build` 通过。
- 关键表单/编辑器加 Vitest（当前会话未补测试用例，建议为 `lib/api.ts`、`features/flows` 校验流程补单测）。
- 手动冒烟：`/tenants/:id` 端到端试运行通道。

## 范围控制

- 桌面优先，小屏降级提示（`AppShell` 内 `useMobileGuard`）。
- 当前未引入 Radix 原生 primitive；Dialog/Tooltip/CommandBar 为轻量手写实现，已保留键盘性与 ARIA。后续如需更强可达性可替换为 `@radix-ui`。

## 剩余风险

- 敏感字段（API Key / 连接信息）回显策略以后端 E3 决策为准；前端默认不回显明文。
- 多租户隔离强度依赖后端 published 版本按 `tenantId` 读取；前端 Switch 仅作数据上下文标记。