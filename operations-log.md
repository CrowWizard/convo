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
- 2026-08-13：整理计划状态：将历史 GoodChip Patchright CLI 计划移动到 `.kilo/plans/已完成和废弃/`；
  企业微信客服和微信公众号标记为暂缓；确认使用 LibreDesk 官方 Widget，取消本项目自研 iframe/Shadow DOM
  Widget，仅保留 LibreDesk 桥接和人工接管控制边界。
- 2026-08-13：确认 LibreDesk 官方 Widget 方案及现有桥接主链已满足计划目标，将
  `embeddable-web-widget.md` 移动到 `.kilo/plans/已完成和废弃/`；人工接管标签和团队同步保留为可选增强。
- 2026-08-13：完成 Conversational Workflow Engine 基础计划收尾，新增独立 `RegexExtractor` 支持 orderId、
  email、phone、amount，并在生产 Composition Root 显式接入；README 架构图同步当前 Runtime 分层管线。
- 2026-08-13：执行 `pnpm build`、`pnpm test:run` 和 `git diff --check`；构建和差异检查通过，28 个测试文件
  共 278 项测试全部通过。将 `conversational-workflow-engine.md` 移动到 `.kilo/plans/已完成和废弃/`。
- 2026-08-13：使用现有 PostgreSQL/Redis 执行多租户隔离集成测试；Redis 相同 sessionId 跨租户隔离通过，
  PostgreSQL 暴露旧库 `users(id)` 单主键导致第二租户同 userId 无法写入。测试数据与 Redis Key 已自动清理。
- 2026-08-13：新增 `0001_users_tenant_composite_pk.sql`，准备将 users 及三个引用外键迁移到 tenantId+userId；
  修复 `PostgresUserStore` 在冲突后返回未实际持久化用户的问题。
- 2026-08-13：执行 `0001_users_tenant_composite_pk.sql`。首次执行发现历史孤儿引用并事务回滚；补充从
  conversations、conversation_events、flow_results 安全回填缺失用户后重新执行成功，共回填 2 个用户。
- 2026-08-13：复核现有 PostgreSQL 约束：users 主键为 tenant_id+id，三个用户外键均为 tenant_id+user_id；
  真实 PostgreSQL/Redis 多租户隔离测试 2 项通过，测试租户、用户、商品和 Redis Key 均已清理。
- 2026-08-13：新增 `pnpm test:infra` 可重复执行真实基础设施隔离测试；`pnpm build`、全量 278 项测试和
  `git diff --check` 通过。将 `1782122072577-multi-tenant-runtime-plan.md` 移动到已完成和废弃目录。
- 2026-08-13：确认淘宝店铺/分类/单品 URL 的自动发现、Patchright 抓取和 LLM Cleaner 已迁移到独立服务；
  将 `1782558896486-product-url-import-plan.md` 标记为废弃并归档。平台仅保留商品维护、Preview/Apply、
  ProductSnapshot 与标准化 API/Snapshot 接收边界，现有服务端 URL 导入代码作为历史兼容待单独下线。
- 2026-08-13：将默认 `tenant_agents.display_name` 定为租户机器人身份唯一真源；话术设置新增必填机器人身份，
  保存时同步 upsert 默认 Agent 和发布 greeting Flow，身份模板必须包含 `{{agentName}}`，问候语必须包含完整身份名。
- 2026-08-13：新增 Responses API 问候语生成器，基于固定身份、persona 和业务资料生成，并拒绝遗漏或改写身份；
  Admin Test 未设置身份时受控拒绝，Session 由后端强制包装为 `admin-test:${actorId}:${token}`。
- 2026-08-13：新增真实 PostgreSQL Admin Test/Greeting 集成测试，覆盖租户作用域、既有 greeting 不覆盖、默认
  Agent 保存、Greeting 版本发布、AI 生成输入和 Session 隔离；将租户测试与 greeting 计划归档。
- 2026-08-13：为 Customer Chat 历史查询新增真实 PostgreSQL 集成测试，覆盖租户/Conversation 隔离、仅
  message_received/reply_sent、空正文过滤、最新 12 条与正序恢复；测试插入 2000 条同会话 Tool 噪声并自动清理。
- 2026-08-13：首次 EXPLAIN 验证发现 PostgreSQL 仍使用单列 type 索引并额外排序；将索引收紧为仅包含有效
  user/assistant 正文的部分复合索引后复测，确认使用 idx_conversation_events_dialogue_history 且低于 100ms。
- 2026-08-13：执行 `pnpm test:infra`、`pnpm build`、`pnpm test:run` 和 `git diff --check`；真实基础设施
  5 项测试通过，全量 280 项通过，5 项外部测试按设计跳过。归档 Customer Chat Context 计划。
- 2026-08-13：确认外部 Knowledge Provider 配置尚未接入 Runtime，当前仅使用内存 Knowledge Provider；
  从 Admin 导航隐藏知识检索服务，并将旧 `/providers/knowledge` 路由重定向首页。后端契约与数据库结构暂时保留。
- 2026-08-13：将 Admin LLM 页面从租户配置改为平台全局只读状态页；不再保存租户 API Key，分别展示并真实测试
  Intento 与 CustomerChat。健康检查验证 Responses API、SSE Streaming，Intento 额外验证 strict JSON Schema。
- 2026-08-13：清理前端和 Admin 契约中的 `llmProviderId`、`knowledgeProviderId` 绑定入口，历史数据库字段保留；
  平台 LLM 继续由环境变量或 Secret Manager 配置，租户直接共享使用。
- 2026-08-13：Tool Test 接入 Ajv 8，对实际内置/租户 Tool JSON Schema 执行无副作用 dry-run 校验，并返回
  字段级错误；`/tenants/:id/test` 升级为租户状态、身份、Flow/Intent、Tool Schema 和全局 LLM 配置预检。
- 2026-08-13：新增平台 LLM 状态/协议单测与真实 PostgreSQL Admin 集成测试，验证平台权限、Tool Schema
  成功/失败分支、预检缺身份提示及保存身份后的全绿结果；`pnpm test:infra` 3 个文件 6 项通过。
- 2026-08-13：并行 TypeScript 检查期间本机 Node 发生 OOM/SIGSEGV 并导致本地 TypeScript 安装文件损坏，
  执行 `pnpm install --force` 恢复依赖后改为 2GB heap 串行验证。后端类型检查、Admin 生产构建和差异检查通过；
  全量业务测试 278 项通过，但 Vitest 末尾 1 个 worker 异常退出，缺失的 5 项引用测试已单独运行并通过。
- 2026-08-13：最终将 Admin TypeScript 检查与 Vite 打包拆开执行，二者均通过；真实 Admin 预检 2 项和平台
  LLM 健康检查 3 项再次通过，Admin 集成测试数据已清理。
- 2026-08-13：Admin Intent Test 改为复用正式 StoreBackedTenantRuntimeConfigResolver/Intent Adapter，真实
  调用平台 Intento 并返回 llm/rule/fallback 来源、候选和 Slot；保持无 Session、Conversation、Event 副作用。
- 2026-08-13：补充真实 PostgreSQL Auth 与租户隔离测试，覆盖错误密码、disabled、Cookie、logout、Flow
  校验、Flow/Intent/Conversation Events/测试会话跨租户拒绝、平台 LLM 权限及总 Admin 正向访问。
- 2026-08-13：停用租户 LLM/Knowledge Provider 写接口，新增并执行历史 Provider 密钥清理迁移，当前库更新
  0 行；抽出 PlatformLlmHealthService、RuntimeIntentDryRunService、ToolDryRun 和 TenantPreflightService。
- 2026-08-13：7 至 10 项完成后，真实基础设施 3 个文件 8 项通过；Intent Adapter 40 项回归通过；禁用 V8
  concurrent recompilation 后全量 284 项通过、8 项外部基础设施测试按设计跳过。将 Admin API 计划归档。
- 2026-08-13：独立 QA 复核发现 adapterBinding=rule 仍调用 LLM、Tool dry-run 命名过度承诺、预检校验所有
  历史 published Flow、密钥迁移误清 secret_ref；均已修复并增加 rule 模式零 LLM 调用回归测试。
- 2026-08-13：最终后端/Admin 类型检查、Admin 生产构建、真实基础设施 8 项、Adapter 定向 42 项通过；
  全量 JSON 报告为 284 项通过、8 项外部测试按设计跳过、0 失败。测试数据与租户 Provider 明文密钥均为 0。
- 2026-08-13：确认 `1783584538265-runtime-policy-state-governance.md` 第一阶段已完成，第二阶段已由
  `1783744322869-runtime-governance-followup-plan.md` 修订接管；将旧计划移动到已完成和废弃目录，避免
  Tool Envelope、Renderer、Flow/Admin 契约和事件回放形成重复待办。
- 2026-08-13：完成 Human Conversation Policy Runtime 行为闭环：skip_slot 仅跳过明确可选 Slot 并由
  ActionExecutor 校验 Flow 转换；Rhythm 真实收紧 Skill/普通回复；Handoff 白名单补充事实支持纠正和撤销；
  Skill lifecycle 统一参与 Price/Trust/Empathy eligibility。
- 2026-08-13：新增 Reply Bounds，超限问题删除问题语义并阻断尾随“谢谢”或 emoji 残句；Flow/Admin Schema
  拒绝 required=true+canSkip=true；新增伪造 skip 决策、Handoff 否定/跨轮撤销、Intent-only Trust 恢复和
  exited Price Intent 不重入测试。
- 2026-08-13：独立 QA 三轮复核 findings 全部关闭并确认可归档。最终类型检查、Admin 生产构建、93 项定向
  行为测试、全量 301 项及真实 PostgreSQL/Redis 8 项通过，0 失败；归档 Human Conversation Policy 计划。
- 2026-08-14：实施商品引用第一批收敛：引用歧义/拦截在 Agent 决策前直接短路并禁止 Tool；ContextBuilder
  拒绝同 tenant、同 session 的跨 user 复用；展示批次按最终回复中的商品顺序创建；引用注册按本轮变更更新来源和最近使用顺序。
- 2026-08-14：新增商品引用 Runtime 集成、Session 用户隔离、最终展示边界和 LRU 淘汰测试；执行
  `pnpm build`、`pnpm test:run`、`git diff --check`，构建通过，32 个测试文件共 306 项通过、8 项跳过，差异检查通过。
- 2026-08-14：为租户 HTTP Tool 增加 SSRF 防护：配置阶段拒绝 URL 凭据、本地/内部 hostname、私网/保留 IP；执行阶段解析全部 DNS A/AAAA 结果并要求全部为公网地址；`fetch` 禁止自动重定向。
- 2026-08-14：新增 `test/http-tenant-tool-security.test.ts`，覆盖 loopback、RFC1918、link-local、metadata、IPv6 ULA、内部域名、DNS rebinding 和公网解析；同步更新租户 HTTP Tool 测试端点。执行 `pnpm build`、`pnpm test:run`、`git diff --check`，构建通过，35 个测试文件共 326 项通过、8 项跳过，差异检查通过。
- 2026-08-14：按部署边界修正租户 HTTP Tool 网络策略：允许 localhost、loopback、RFC1918、IPv6 ULA 和纯内网 DNS 结果；公网目标必须使用 HTTPS；继续拒绝 metadata/link-local、组播、未指定与文档/基准保留地址，以及公私网混合 DNS 结果和重定向。
- 2026-08-14：执行租户 HTTP Tool 安全定向 62 项、`pnpm build`、`pnpm test:run`、`git diff --check`；35 个测试文件共 326 项通过、8 项跳过，差异检查通过。
- 2026-08-14：实施通用引用能力扩展：Runtime 层新增 tenant/session SessionLock，Queue 锁改为 messageId 粒度；商品引用增加
  material/color/size 定位、当前 Catalog 重查和安全属性投影；service/time/order 相对引用增加类型筛选，地址/联系人/订单仅在
  当前 Flow 正在收集对应 Slot 时复用；Public State、模板、Intent LLM 输入和事件 Payload 增加敏感字段脱敏；新增受控 LLM
  低敏候选选择器及本地候选范围验证。
- 2026-08-14：新增 Runtime SessionLock、商品属性、当前事实、受控候选选择测试；更新 Queue 并发契约测试。执行
  `pnpm build`、`pnpm test:run`、`git diff --check`，构建通过，34 个测试文件共 313 项通过、8 项跳过，差异检查通过。
- 2026-08-14：完成通用引用计划归档收敛：ReferenceEntity 增加 tenant/user/session scope；订单 Tool 执行前验证引用 scope；
  FlowResult、事件正文、Public State 和 LLM 上下文统一脱敏；Redis Session 增加 30 天 TTL；Session metadata 记录注册、消解、
  澄清、拦截、候选拒绝和敏感拦截计数。
- 2026-08-14：补齐 ReferenceRegistrar、ReferencePolicy、订单 scope、TTL、FlowResult/事件脱敏、商品下架、LLM 越界拒绝和
  Runtime 并发不丢引用状态测试。执行 `pnpm build`、`pnpm test:run`、`git diff --check`，39 个测试文件共 336 项通过、8 项跳过；
  真实 PostgreSQL/Redis 基础设施 2 项通过。将 `20260730-universal-reference-and-product-attribute-plan.md` 移入已完成和废弃目录。
