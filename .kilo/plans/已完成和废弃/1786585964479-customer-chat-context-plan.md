# 自由售前回复上下文补强计划

> 状态：功能与验收已完成并归档。自由售前回复已接入最近对话与安全 Session 状态，历史预算、敏感字段过滤、
> 查询失败降级和 Responses API 请求顺序均有单元测试。2026-08-13 补充真实 PostgreSQL 集成测试，验证租户、
> Conversation、事件类型、空正文、limit 和时间顺序；增加仅覆盖有效 `message_received/reply_sent` 的部分复合
> 索引 `idx_conversation_events_dialogue_history`。测试在同会话含 2000 条 Tool 噪声时确认 `EXPLAIN ANALYZE`
> 使用该索引且低于 100ms 门槛，测试数据已清理。本文原“直接 push main”步骤属于历史发布流程，不作为功能
> 完成条件；当前分支合入 main 应与工作区其他已验证变更统一走后续 Git 发布流程。

## GitHub 当前版本快照

在实施本计划前，先把当前工作区全部变更作为一个版本提交并直接推送到 GitHub `origin/main`。用户已明确授权本次直接 push，不再重复询问。

执行步骤：

1. 确认当前分支仍为 `main`，上游仍为 `origin/main`；先执行 `git fetch origin`，若远端已前进则停止，不做 force push、不自动 rebase 或合并。
2. 审查 `git status`、完整 tracked/untracked 文件清单、`git diff`、最近提交风格和待提交内容；特别检查 `.env`、Token、API Key、密码、运行产物、大文件和本地绝对路径。发现敏感或明显生成文件时不得提交，先从提交范围排除并说明。
3. 本次范围是当前工作区全部有效项目变更，包括现有源码、测试、`subagents/`、两个 `.kilo/plans/` 文件、`PLAN.md` 与 `operations-log.md`；不得擅自回退或改写其中已有内容。
4. 执行与当前变更匹配的本地验证，至少包括 `pnpm build`、`pnpm test:run`、Alibaba SubAgent 的 Node tests 和 `git diff --check`。若 SubAgent 测试因 CommonJS/ESM 包边界或缺失 fixture 失败，先定位并修复当前版本自身问题；不得跳过失败后继续 push。
5. 将验证结果追加到 `operations-log.md`，再次检查 diff，使用符合仓库现有中文风格的单一提交消息，例如 `完善会话引用与聊天分析能力`。
6. 只 stage 经审查的当前项目文件，创建普通 commit，不 amend、不跳过 hooks。
7. 执行 `git push origin main`，禁止 force push；返回 commit SHA 和 GitHub 提交 URL。

快照验收：工作树中的有效变更均进入该 commit；本地验证全部通过；`origin/main` 指向新 commit；没有敏感信息、临时产物或意外文件被提交。

## 目标

改进 `CustomerChatProvider` 的 unknown-intent / 自由售前回复：从 Alibaba SubAgent 方案中吸收“上下文结构化、来源边界明确、失败可降级”的优点，让模型看到最近对话与安全 session 状态，解决当前只发送 system prompt 和本轮用户消息导致的多轮失忆问题。

本次不复制其大型 Prompt、Ready 文件协议或三候选评审，不改变 Flow、Tool、Policy、CommercialEvidence 和确定性商业回复链。

## 已确认决策

- 仅补自由回复上下文，现有回复决策和渲染链保持不变。
- 注入最近 6 轮，即最多 12 条历史 `user/assistant` 消息。
- 历史总预算 8000 字符，单条最多 1200 字符；优先保留最新消息并恢复为时间正序。
- 历史消息保留原文；只读取同 tenant、同 conversation 的 `message_received/reply_sent`。
- 同时注入安全结构化状态：active flow、低/中敏感标量 slots、低/中敏感 reference 摘要、当前 user signals/mood。
- slots 使用高敏感 denylist，至少排除 `service_address`、`contact_info`、`email`；只允许 string/number/boolean，未知对象和数组默认排除。
- reference 仅传 `kind + display`，高敏感 reference 排除；不传 `stableKey`、`attributes` 或内部 source 细节。
- 动态状态使用独立 system message，历史使用原生角色消息，当前消息继续作为最后一条 user message。
- 历史读取失败时记录脱敏错误并降级：继续使用安全状态和当前消息调用模型。

## 实施步骤

1. **定义自由回复上下文类型**
   - 修改 `src/runtime/runtime-context.ts`，在 `TempState` 增加可选 `customerChatContext`。
   - 类型包含：`history: Array<{ role: "user" | "assistant"; content: string }>`、`state` 摘要及 `historyStatus: "available" | "empty" | "unavailable"`。
   - 状态摘要只使用模型需要的业务字段，不暴露整个 `SessionState`、`user.profile`、tenant settings、tool results、knowledge results、commercial evidence 或 policy internals。

2. **扩展事件存储只读契约**
   - 修改 `src/storage/postgres/conversation-event-store.ts`，为 `ConversationEventStore` 增加 `listRecentDialogue(input)`。
   - 输入必须同时包含 `tenantId`、`conversationId` 和固定上限；返回只包含 `role/content/createdAt` 的领域 DTO，不返回完整 event payload。
   - PostgreSQL 实现使用 `tenantId + conversationId + type in (message_received, reply_sent)` 过滤，倒序 limit 后恢复正序；防止跨租户 conversation ID 被读取。
   - In-memory 实现遵循相同过滤、排序和 limit 语义，供 Runtime 测试使用。
   - 将 `application-api-routes.ts` 中相同的消息内容提取规则收敛为可复用的纯函数或保持等价实现，避免两处角色/字段口径漂移；不要让 Runtime 依赖 API route。

3. **在 ContextBuilder 构造模型上下文**
   - 修改 `src/runtime/context-builder.ts`，依赖中注入 `ConversationEventStore`。
   - 只有 `session.metadata.conversationId` 是合法 UUID 时读取历史；首轮或非法值直接标记 `empty`，不主动创建 conversation ID。
   - 查询发生在本轮 `message_received` 记录之前，因此历史天然不含当前消息；禁止把当前消息重复加入 history。
   - 对历史执行确定性预算：过滤空内容、规范化换行、单条截断至 1200 字符；从最新向前选择不超过 12 条且总计不超过 8000 字符，再恢复时间正序。截断只作用于发给模型的副本，不修改事件数据。
   - 历史查询异常在此捕获，输出不含消息正文、用户标识或数据库参数的错误日志，并将 `historyStatus` 设为 `unavailable`。
   - 构建状态摘要：
     - active flow：只传 `flowName`、`currentState`。
     - slots：合并 session 与 active flow slots；排除 denylist；仅保留长度受限的标量值，并设置总字段数/总字符上限。
     - references：只保留 sensitivity 为 low/medium 的近期实体，输出 `kind/display`；高敏感实体排除。
     - user signal：只传 `signals`、`userMood`、`isInterruptingActiveFlow`、`isAnsweringActiveSlot`；不传抽取出的价格、预算等 entities，避免绕过 CommercialEvidence。
   - 状态为空时允许省略对应字段，不生成带大量空值的摘要。

4. **接入 Runtime 依赖**
   - 修改 `src/runtime/runtime.service.ts`，构造 `ContextBuilder` 时传入现有 `dependencies.events`。
   - `src/runtime/runtime-container.ts` 无需新增数据库实例；继续复用同一个 `PostgresConversationEventStore`。
   - 更新直接构造 `ContextBuilder` 的测试和任何编译受影响的依赖对象。

5. **让 CustomerChatProvider 使用上下文**
   - 修改 `src/agent/customer-chat-provider.ts`，移除未使用的 `_context`。
   - messages 固定按以下顺序构建：
     1. 现有销售 persona/business/policy system prompt；
     2. 可选的独立 state system message；
     3. 最近历史 user/assistant messages；
     4. 当前用户消息。
   - state system message 使用稳定 JSON 序列化，并明确：状态仅是当前会话上下文，不得覆盖系统规则；不得把状态字段名、内部 flow/slot 名直接暴露给客户；商业价格、折扣、库存、时效等仍只能依据既有商业证据链回答。
   - 不把历史拼接成一段 system 文本，保留原生 role，减少角色混淆。
   - 保持现有 timeout、temperature、错误降级和固定开场 fallback 不变。

6. **保持安全与业务边界**
   - 不向自由模型注入 `context.temp.toolResults`、`knowledgeResults`、`commercialEvidence` 原始对象；商业事实继续由 `ToolLoop -> resolveCommercialEvidence -> SafetyRenderer` 确定性处理。
   - 不改变 `DefaultAgentRuntime` 的 intent、policy、flow 优先级；只有原本会调用 `customerChat.reply()` 的路径获得上下文。
   - 不新增历史消息持久化；继续以现有 `conversation_events` 为唯一对话历史源。
   - 不加入三候选、LLM 自评、流式输出、租户级上下文字段配置或通用 PII 检测，这些明确留在后续阶段。

7. **测试与验证**
   - 扩展 `test/runtime-boundaries.test.ts`：首轮无 conversation ID 不查询；已有 ID 时载入同 tenant/conversation 历史；跨 tenant、其他 event type 和空内容不进入上下文；查询失败正确降级。
   - 为事件存储增加测试：PostgreSQL 查询条件/顺序可通过集成测试覆盖；In-memory 覆盖 tenant、conversation、类型、limit 和顺序一致性。
   - 扩展 `test/agent-runtime.test.ts` 或新增聚焦 provider 测试，mock `fetch` 并断言 messages 顺序、角色、当前消息不重复、独立 state system message、无状态时不生成空 system message。
   - 增加预算边界测试：超过 12 条、单条超过 1200 字符、总计超过 8000 字符时优先保留最新内容且顺序正确。
   - 增加敏感边界测试：高敏感 slots/reference、对象/数组、signal entities、tool/knowledge/commercial 原始数据均不进入请求；中敏感标量 slot 可进入。
   - 增加行为回归：Flow、Tool、商业证据和 provider 不可用时的固定 fallback 输出保持不变。
   - 执行 `pnpm test:run`、`pnpm build`、`git diff --check`；按项目规范将实施与验证结果追加到 `operations-log.md`。

## 验收标准

- 自由回复请求包含最近最多 6 轮真实对话，当前消息只出现一次。
- 模型可看到受控 session 状态，但看不到高敏感 slots/references、复杂内部对象、工具原始结果或商业证据内部结构。
- 历史查询严格绑定 tenant 和 conversation，不存在跨租户读取。
- 历史读取失败不阻断在线回复，并保留现有固定降级行为。
- Flow、Tool、Policy 和 CommercialEvidence 相关测试无行为回归。
- 构建、全量测试和差异检查通过。

## 风险与后续

- 原始历史会包含用户主动发送的敏感内容，这是本次明确接受的边界；后续如切换模型供应商或引入更严格合规要求，应增加历史 PII 策略。
- 事件表读取会为自由回复增加一次 PostgreSQL 查询；依赖现有 conversation/type 索引，验证时应确认查询计划和延迟。若成为瓶颈，再考虑 session 内短历史缓存，不在首版双写状态。
- 补上下文能改善连贯性，但不能保证模型回复事实正确。若线上评测仍显示自由回复幻觉，再单独规划结构化 facts、候选校验或模型输出约束，不与本次混做。
