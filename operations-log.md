# 操作日志

- 2026-07-21：检查 `admin/src/features/testing/TenantTestPage.tsx`、`admin/src/features/intents/IntentsPage.tsx` 及相关 Admin API。
- 2026-07-21：测试页支持选择历史会话并复用其 `sessionId` 继续对话；历史详情移动到对应记录下方内联展开。
- 2026-07-21：Intents 客户示例输入支持回车分行追加，保存时过滤空白行。
- 2026-07-21：执行 `npm run build`，TypeScript 检查与 Vite 生产构建通过。
- 2026-07-21：执行 `git diff --check`，通过。
- 2026-07-21：修复客户示例回车问题，编辑时保留空行，失焦时再清理，避免受控值重写导致光标跳回文本末尾。
- 2026-07-21：历史测试记录增加“继续此会话”按钮，点击记录仍可展开查看详情。
- 2026-07-21：再次执行 `npm run build`，通过。
- 2026-07-21：按交互调整移除“继续此会话”按钮；点击历史记录头部负责展开/合并，并同步 session 状态文案与选中背景。
- 2026-07-21：执行 `npm run build`，通过。
- 2026-07-21：修复历史会话展开态圆角，Header 与详情区域保持上圆角、下圆角的连续衔接。
- 2026-07-21：执行 `npm run build`，通过。
- 2026-07-21：按观察请求，选中历史项时移除外层 Header 的边框和圆角，展开详情也移除边框，仅保留内部背景层用于对比效果。
- 2026-07-21：执行 `npm run build`，通过。
- 2026-07-21：统一历史 Header 与展开详情的蓝色 tint，详情改为 `primary/5`，消除展开区域的背景断层。
- 2026-07-21：执行 `npm run build`，通过。
- 2026-07-21：移除历史会话选中态的边框变化；新会话的 session ID 不再由前端添加 `admin-test:` 前缀，后端仍固定使用 `admin-test` channel 区分测试会话。
- 2026-07-21：执行 `npm run build`，通过。
- 2026-07-21：按反馈恢复选中行原有文字样式，仅使用更深、更偏蓝的 `primary/15` 背景和边框强调。
- 2026-07-21：执行 `npm run build`，通过。
- 2026-07-21：修复历史会话合并后仍沿用旧 session 的问题，合并时显式创建新 session；选中行改为 primary 实色高对比状态。
- 2026-07-21：执行 `npm run build`，通过。
- 2026-07-21：修复顶部 session 仅显示后 8 位的问题，展开历史会话时显示完整会话 ID；进一步加深展开态 Header 背景并增加轻阴影。
- 2026-07-21：执行 `npm run build`，通过。
- 2026-07-28：新增租户应用管理、一次性 API Key 生成与复制，以及基于 Key 的会话查询和发消息接口。
- 2026-07-28：执行 `pnpm build && pnpm --dir admin typecheck`，通过。
- 2026-07-28：执行 `pnpm test:run && pnpm --dir admin test:run && git diff --check`，244 个后端测试和 1 个前端测试通过。
- 2026-07-28：修复应用 API Key 复制，增加非安全上下文的兼容复制回退；应用支持永久删除。
- 2026-07-28：执行 `pnpm build && pnpm --dir admin typecheck && pnpm test:run && pnpm --dir admin test:run && git diff --check`，245 个测试通过。
- 2026-07-28：新增 `openapi.yaml`，定义租户应用会话查询与发消息接口的 OpenAPI 3.0.3 文档。
- 2026-07-28：租户应用 API 鉴权切换为 `Authorization: Bearer <API Key>`，并同步 OpenAPI 文档。
- 2026-07-28：执行 `pnpm build && pnpm test:run && git diff --check`，244 个测试通过。
- 2026-07-28：核查运行中的 API、Vite 代理与数据库应用记录，确认提供的 API Key 未匹配任何有效应用，故返回 `unauthorized`。
- 2026-07-28：为应用 API 鉴权新增脱敏诊断日志，记录认证头形态、Key 前缀、长度和哈希前缀，不记录完整密钥。
- 2026-07-28：重启本地 API 并复现请求；日志确认收到的 Key 前缀为 `conv_D2JEpWsb`、长度 48、哈希前缀 `4c2d750e8b4b`，未匹配有效应用记录。
- 2026-07-28：执行 `pnpm build && pnpm test:run && git diff --check`，244 个测试通过。
- 2026-07-28：创建临时有效应用 Key 验证 Bearer 鉴权，`GET /api/apps/conversations` 返回 HTTP 200 及 tenant-3 会话列表；验证后已删除临时应用记录。
- 2026-07-28：应用会话列表同步后台会话页规则，过滤 `admin-test` 试聊会话；OpenAPI 文档已标注该行为。
- 2026-07-28：执行 `pnpm build && pnpm test:run && git diff --check`，244 个测试通过。
- 2026-07-28：纠正应用会话发消息语义，改为通过会话绑定渠道异步主动向客户发送，不再触发 AI、Flow 或自动回复。
- 2026-07-28：执行 `pnpm build && pnpm test:run && git diff --check`，244 个测试通过。
- 2026-07-28：修复 OpenAPI YAML 未引号包裹 `Authorization: Bearer` 描述导致的语法错误；本地 YAML 解析通过。
- 2026-07-29：应用接口会话列表限制为最近 20 条；会话消息列表限制为最新 20 条并按创建时间正序返回。
- 2026-07-30：将通用指代与商品属性引用计划迁移至 `.kilo/plans/20260730-universal-reference-and-product-attribute-plan.md`，根目录 `PLAN.md` 恢复为管理后台计划。
- 2026-07-29：在 `PLAN.md` 增加通用指代与商品属性引用实施计划，包含 Referent Registry、商品属性语义、受控 LLM、分阶段实施与测试策略。
- 2026-07-30：实现会话级 Referent Registry，新增实体、展示批次、焦点、容量淘汰、商品属性规范与敏感引用策略。
- 2026-07-30：Runtime 在显式 slot 提取后解析引用；目录工具完成且实际回复时登记商品展示批次，商品详情查询建立焦点，并记录引用注册、消解、歧义和拦截事件。
- 2026-07-30：新增序号、属性、焦点和歧义引用测试，并扩展 Redis Session round-trip 覆盖 `referenceState`。
- 2026-07-30：执行 `pnpm build`、`pnpm test:run` 和 `git diff --check`；构建通过，26 个测试文件、249 项测试通过，差异检查通过。
- 2026-07-30：修复客户聊天模型将内部 Agent 名称作为回复前缀的问题；默认问候不再包含名称，系统提示明确禁止输出角色标签，仅在用户询问身份时说明名称。
- 2026-07-30：执行 `pnpm vitest run test/intent-routing.test.ts test/conversation-skills.test.ts && pnpm build && git diff --check`，38 项定向测试、构建和差异检查均通过。
- 2026-07-30：修复小聊重定向在存在中断 Flow 时错误暗示“前面那件事”的问题；问候统一使用中性话术，不向客户暴露内部会话状态。
- 2026-07-30：执行 `pnpm vitest run test/agent-runtime.test.ts test/conversation-skills.test.ts test/intent-routing.test.ts && pnpm build && git diff --check`，50 项定向测试、构建和差异检查均通过。
- 2026-08-13：审查当前版本全部源码、测试、SubAgent 与计划文件，确认 GitHub `origin/main` 未领先且未发现真实密钥或异常大文件。
- 2026-08-13：为 Alibaba Chat Analysis 脚本增加局部 CommonJS 包边界，并将外部宿主 `prompt/cgs_prompt.md` 调整为可选跨仓库契约，避免根 ESM 配置和缺失宿主资产阻断本仓库验证。
- 2026-08-13：执行 `pnpm build`、`pnpm test:run`、三组 Chat Analysis Node tests 与 `git diff --check`；主项目 249 项、SubAgent 110 项测试通过。
- 2026-08-13：实施自由售前回复上下文补强，仅为 `CustomerChatProvider` 注入同租户同会话的近期对话与安全状态摘要；
  Flow、Tool、Policy 和 CommercialEvidence 决策链保持不变。
- 2026-08-13：扩展 PostgreSQL 与 in-memory 会话事件读取契约，统一消息内容提取；历史按最多 12 条、单条 1200 字符、
  总计 8000 字符裁剪，读取失败可脱敏降级。
- 2026-08-13：新增上下文边界与 Provider HTTP 请求测试；执行聚焦测试，3 个测试文件共 26 项测试通过。
- 2026-08-13：执行 `pnpm build`、`pnpm test:run` 和 `git diff --check`；构建通过，27 个测试文件共 256 项测试通过，差异检查通过。
- 2026-08-13：QA 复核发现租户 Flow 动态 `slotPolicy.sensitivity=high` 未纳入自由回复状态摘要过滤；已接入 FlowRegistry 敏感字段集合并新增回归测试。
- 2026-08-13：执行上下文定向测试、`pnpm build` 和 `git diff --check`；27 项定向测试、构建和差异检查通过。
- 2026-08-13：审查 LLM 调用链，确认 Intento 与 CustomerChat 原先均直接使用 Chat Completions、未配置
  `response_format=json_object` 且未使用 Streaming；管理端 LLM Slot Provider 仅为未接入运行时的 dry-run 配置。
- 2026-08-13：新增共享 OpenAI Responses API 客户端，将实际 LLM 调用迁移到 `/responses` 与 SSE Streaming；
  Intento 使用动态 strict JSON Schema，并保留 Zod 二次业务校验，CustomerChat 保持现有完整文本回复契约。
- 2026-08-13：新增 Responses 请求、JSON Schema 和跨 chunk SSE 拼接测试；执行 `pnpm build`、LLM 定向测试与
  `git diff --check` 均通过。全量 258 项用例逻辑通过；Vitest 默认 forks 在套件末尾出现 worker 异常退出，
  threads 降级亦触发 Node SIGSEGV，未完成的 2 个文件已分别运行并通过。
- 2026-08-13：根据独立 QA 复核补充 `response.incomplete` 拒绝处理，避免发送截断文本；Intento 不再隐式新增
  10 秒超时，并将 strict Schema 与本地校验收紧到当前配置的 intent code 和 slot ID。
- 2026-08-13：完成 Responses API 兼容收敛：CustomerChat Provider 改为明确的 Responses 命名且默认不发送
  `temperature`；Intento 调用失败时返回已计算的 RuleBased 结果，并在初始化时拒绝同名 Slot 的类型冲突。
- 2026-08-13：补充 HTTP 错误、failed/incomplete、空流、CRLF、UTF-8 跨 chunk、非流式嵌套输出、Query
  Expansion strict Schema 和规则降级测试；同步修正环境变量示例与 Responses API 网关能力说明。
- 2026-08-13：执行 `pnpm build`、`pnpm test:run` 和 `git diff --check`；构建通过，28 个测试文件共
  270 项测试全部通过，差异格式检查通过。
- 2026-08-13：根据第二轮独立 QA 复核，要求 SSE 必须收到 `response.completed`，并校验非流式 failed/incomplete
  状态；修复零 Slot Schema、未知 Slot 类型和跨 Intent Slot 污染，规则故障降级仅接受 0.95 精确命中。
- 2026-08-13：清理 README 中未接入运行时的旧 `LLM_*` 配置说明并纠正 BASE_URL 可选语义；再次执行
  `pnpm build`、`pnpm test:run` 和 `git diff --check`，28 个测试文件共 274 项测试全部通过。
- 2026-08-13：最终收紧非流式 Responses 响应，仅接受 `status=completed`；修正文档中的 Intento 启用条件与
  stream 请求能力描述。最终构建、差异检查通过，28 个测试文件共 277 项测试全部通过。
