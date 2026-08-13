# Runtime 状态、策略与工具治理两阶段计划

> 状态：第一阶段已完成，第二阶段原方案已废弃并归档。当前 Runtime 已落地 StateTracker、ToolPolicy、
> ConversationAction、SafetyRenderer/HumanStyleRenderer、ContextBuilder、ActionExecutor、ToolLoop、
> ResponseRenderer 和 EventRecorder；原第二阶段若继续执行会与现有 SkillRuntime 和 Pipeline 重复建设。
>
> 尚未完成的 PolicyDecision 运行时 Schema、结构化 Flow style、ToolResultEnvelope、自定义 Tool Response
> Mapping、Renderer 边界和完整事件回放，统一由活动计划
> `1783744322869-runtime-governance-followup-plan.md` 接管。本文仅保留为历史设计和第一阶段实施记录，
> 不再作为独立待办来源。

## 目标

把 `change` 中的建议吸收到当前项目，但不推倒现有 `RuntimeService -> AgentRuntime -> FSM -> ToolExecutor` 模式。

本计划分两段：

- 第一段：基于现有实现做兼容增强，优先补齐状态先行、工具审批、工具失败降级、基础策略审计。
- 第二段：做更好的可维护性改造，逐步拆清 Context、State、Policy、Action、Tool Loop、Renderer 边界。

## 当前审核结论

- 当前工具调用不是 LLM 自由决定，而是 `FlowDefinition.states.*.tool` 经 `FsmEngine.advance()` 触发，再由 `RuntimeService.executeToolStep()` 调用 `ToolExecutor.execute()`，这是正确资产，必须保留。
- 当前已有 `SessionState`，包含 `activeFlow`、`flowStates`、`flowStack`、`slots`、`metadata`，但状态更新分散在 `RuntimeService`、`DefaultAgentRuntime`、`ToolExecutor`。
- 当前已有有限工具循环，`RuntimeService.runActiveFlow()` 最多 10 步，但工具异常没有统一隔离，部分 tenant HTTP tool 配置错误会向上抛出。
- 当前工具结果可能直接通过 `reply` 返回给用户，例如 `formatProductReply` 和 tenant HTTP tool 的 `replyField` / fallback reply，这与“工具只给事实，Renderer 负责话术”的长期目标冲突，但不能第一阶段硬切。
- 当前事件表 `conversation_events.type` 是 text，不是数据库 enum；新增事件类型只需更新 TypeScript union、事件查询展示和测试，不需要数据库迁移。
- 当前后台已暴露 `collectCustomerLastName` 设置，但 `RuntimeService.resolveDialoguePolicy()` 固定返回 `false`，且 `booleanSetting()` 未使用，这是运行时和后台配置不一致。
- 当前 Flow/Admin 合约只支持 `tool.name/input`，没有 `allowedTools`、`action`、`style`、`constraints`、工具风险等级，第一段不要改 DSL，第二段再扩展可选元数据。

## 架构决策

方案 A：渐进式增强当前 Runtime 管线。

- 优点：风险低，兼容已发布 Flow、现有测试和后台 DSL。
- 缺点：第一段仍会保留部分历史职责混杂，比如工具 `reply` 直出兼容。
- 结论：推荐。

方案 B：立即重写为完整 `ContextBuilder -> StateTracker -> PolicyEngine -> ToolLoop -> Renderer`。

- 优点：边界最清晰。
- 缺点：会同时影响 Runtime、Agent、FSM、Flow DSL、Admin 合约和大量测试，回归风险高。
- 结论：不推荐本轮直接采用。

## 完成后转向 `change` 的难度判断

结论：完整完成本计划后，再转向 `change` 不麻烦；本计划第二段已经在向 `change` 的目标架构收敛。

关键判断：

- 如果只完成第一段就转向 `change`，会有中等成本，因为第一段仍保留 `RuntimeService` 编排、工具 `reply` 直出兼容和 `AgentRuntime` 混合策略职责。
- 如果完成第一段和第二段，再转向 `change`，主要是命名和主次关系调整，不是推倒重来。
- 完成本计划后，`ContextBuilder`、`StateTracker`、`PolicyRuntime`、`ActionExecutor`、`ToolLoop`、`ResponseRenderer` 都会存在，和 `change` 的流程基本一一对应。
- 仍然保留 `FSM/Flow` 是有意设计：它承担确定性流程执行，不和 `change` 冲突；后续只需要把它视为 `ActionExecutor` 或 `ToolLoop` 内部的一种执行器。
- 真正需要迁移的 legacy 点只有三个：工具结果 `reply` 直出、`AgentRuntime` 命名和职责、旧 Flow 缺少 action/style/constraints 元数据。

为避免未来转向困难，实现时必须遵守：

- 新接口命名优先使用 `PolicyRuntime`、`ResponseRenderer`、`ToolLoop` 这类中性名称，不再扩大 `DefaultAgentRuntime` 的职责。
- `AgentDecision` 只作为执行层动作，`PolicyDecision` 才表达客服行为策略。
- 所有新 Flow DSL 字段必须可选，不能要求历史 Flow 一次性迁移。
- 工具 `reply` 兼容路径必须标记为 legacy，并通过事件记录，不能继续扩展成主路径。
- LLM 只能进入 `ResponseRenderer` 或受控理解环节，不能绕过 `PolicyRuntime` 和 `ToolPolicy`。

## 不做范围

- 不让 LLM 自由选择和执行工具。
- 第一段不修改已发布 Flow DSL 结构，不要求迁移历史 Flow。
- 第一段不删除工具结果中的 `reply` 兼容行为。
- 第一段不引入新的数据库表。
- 不把第二段的 skill taxonomy 做成一次性大配置系统。

## 第一段：基于现有实现的兼容增强

### 阶段 1：状态先行与对话设置补齐

目标：让“用户消息先影响状态，再进入 AgentRuntime 决策”成为显式代码结构，同时不改变现有 Flow 行为。

实施任务：

- 新增 `src/runtime/state-tracker.ts`，提供 `StateTracker.update(context, policy)`。
- 先把当前 `RuntimeService` 中全局状态更新逻辑迁入或委托给 `StateTracker`：客户姓氏抽取、基础服务上下文槽位抽取、session metadata 更新。
- `RuntimeService.handleMessage()` 中在 `agent.decide(context)` 前调用 `stateTracker.update()`。
- `resolveDialoguePolicy()` 改为读取 `settings.collectCustomerLastName`，默认值建议保持当前运行时行为 `false`，避免突然对线上租户追加问姓；后台保存为 `true` 时才启用。
- 增加轻量 `state_updated` 事件，只在本轮确实产生状态变更时记录，payload 包含 `changes`，不要记录敏感原文之外的新隐私字段。
- 保留 `DefaultAgentRuntime.decideActiveFlow()` 内的 active flow slot extraction，第一段不强行搬迁，避免双写和流程回归。

受影响文件：

- `src/runtime/runtime.service.ts`
- `src/runtime/runtime-context.ts`
- `src/types/events.ts`
- 新增 `src/runtime/state-tracker.ts`
- `test/runtime-service.test.ts`

验收标准：

- 已启用 `collectCustomerLastName=true` 的租户会按设置收集称呼。
- 未启用的租户保持现有不追加问姓行为。
- 状态变更有 `state_updated` 事件。
- 原有 active flow、slot 填充、打断恢复测试不回归。

### 阶段 2：工具权限审批与失败隔离

目标：工具执行前有 runtime 审批，工具失败不会炸掉整轮消息。

实施任务：

- 新增 `src/tools/tool-policy.ts`，定义 `ToolPolicy`、`ToolPermissionDecision`、`DefaultToolPolicy`。
- `DefaultToolPolicy` 第一段采用兼容策略：允许已注册 built-in/product tool，允许当前 tenant active tool，拒绝未知工具，拒绝明显无效的 tenant HTTP runtime 配置。
- `RuntimeServiceDependencies` 增加可选 `toolPolicy`，容器里注入默认实现；测试 helper 可使用默认允许实现或真实默认实现。
- `RuntimeService.executeToolStep()` 在 `tools.execute()` 前调用 `toolPolicy.canExecute()`。
- 工具被拒绝时记录 `tool_denied` 事件，返回安全降级回复，不继续执行该工具。
- `executeToolStep()` 捕获 `ToolExecutor.execute()` 抛出的错误，记录 `tool_failed` 事件，返回安全降级回复。
- `tool_called` 事件只在权限通过后记录，避免审计里误以为被拒工具已经调用。

受影响文件：

- `src/runtime/runtime.service.ts`
- `src/runtime/runtime-container.ts`
- `src/tools/tool-policy.ts`
- `src/tools/tool-executor.ts`，必要时暴露只读查询能力，不泄露私有 registry 细节
- `src/types/events.ts`
- `test/tool-execution.test.ts`
- `test/runtime-service.test.ts`

验收标准：

- 未知工具不再表现为未捕获异常，而是受控降级。
- 被拒工具写入 `tool_denied`。
- tenant HTTP tool 配置错误写入 `tool_failed` 或 `tool_denied`，不导致 `handleMessage()` reject。
- 现有 `searchProducts`、`formatProductReply`、tenant HTTP tool 正常路径继续通过。

### 阶段 3：工具结果入状态与有限 Final Policy Check

目标：工具结果先进入状态，再做一次轻量最终策略检查；第一段保持 `reply` 兼容。

实施任务：

- 明确 `ToolExecutor` 的职责：执行工具、保存 `context.temp.toolResults`、应用 output mappings。
- 在 `RuntimeService.executeToolStep()` 工具执行后调用 `StateTracker.applyToolResults(context, toolName, toolResult)`。
- 新增轻量 `FinalPolicyCheck` 或在 `RuntimeService` 中先实现私有方法 `checkToolResultForReply()`。
- 第一段的 Final Policy Check 只做安全约束：空回复不直出、失败结果使用降级话术、疑似敏感错误详情不直出。
- 保留工具 `reply` 直出兼容，但统一经过 renderer/safety 方法后返回。
- 记录 `policy_decided` 事件，payload 至少包含 `stage: "after_tool"`、`action`、`toolName`、`usedToolReply`。

受影响文件：

- `src/runtime/runtime.service.ts`
- `src/runtime/state-tracker.ts`
- `src/types/events.ts`
- `test/runtime-service.test.ts`
- `test/tool-execution.test.ts`

验收标准：

- 工具结果可在 `state.toolResults` 和 session slots 中继续看到。
- 工具失败不会把 HTTP body、异常栈或内部错误细节直接回给客户。
- 依赖 `formatProductReply` 的商品查询回复不回归。

### 阶段 4：Action 标准化的最小落地

目标：先建立统一 action 语言，用于日志、审计和后续 Renderer，不急着改 Agent 返回结构。

实施任务：

- 新增 `src/runtime/conversation-action.ts`，定义第一批 `ConversationAction`：`answer_directly`、`ask_slot`、`clarify_intent`、`continue_flow`、`interrupt_flow`、`call_tool`、`handoff_to_human`、`close_conversation`、`safe_fallback`。
- 在 `RuntimeService.executeDecision()` 周边根据现有 `AgentDecision.type` 派生 action，不改变 `AgentPlan` 返回结构。
- 每轮至少记录一次 `policy_decided` 事件，包含 `primaryDecisionType`、`action`、`activeFlow`、`allowedTools`。
- 后台会话事件页无需新增强类型，只需确认新事件能按现有 `kind: string` 展示。

受影响文件：

- `src/runtime/runtime.service.ts`
- `src/runtime/conversation-action.ts`
- `src/types/events.ts`
- `admin/src/features/conversations/ConversationsPage.tsx`，仅在需要更细筛选时调整
- `test/runtime-service.test.ts`

验收标准：

- 事件流能看到本轮策略 action。
- `DefaultAgentRuntime` 的现有单元测试不需要因为返回对象新增字段而大面积改写。
- 后续第二段可以基于 action 做 Renderer 和策略拆分。

## 第二段：面向可维护性的结构改造

### 阶段 5：拆出 Runtime Pipeline 边界

目标：让主流程从一个大 `handleMessage()` 变成清晰的可测试 pipeline。

实施任务：

- 新增或整理以下边界：`ContextBuilder`、`StateTracker`、`PolicyRuntime`、`ActionExecutor`、`ToolLoop`、`ResponseRenderer`。
- `RuntimeService.handleMessage()` 只负责编排：加载上下文、调用 pipeline、保存 session、记录最终 reply。
- 将 `extractCustomerLastName()`、`isIdentityQuestion()`、`renderTemplate()` 等私有方法迁到对应模块。
- 保留 `AgentRuntime` 作为现有策略入口，逐步让它实现 `PolicyRuntime` 接口。

验收标准：

- `runtime.service.ts` 明显变薄，单个私有方法职责收敛。
- 每个边界有独立单元测试。
- 端到端测试保持通过。

### 阶段 6：PolicyDecision 与 ConversationAction 正式化

目标：把“系统执行动作”和“客服行为动作”分离。

实施任务：

- 定义 `PolicyDecision`：`primarySkill`、`supportingSkills`、`action`、`allowedTools`、`style`、`constraints`、`reasonCodes`。
- 保留 `AgentDecision` 作为执行层动作：`start_flow`、`continue_flow`、`interrupt_flow`、`update_slots`、`reply`、`call_knowledge`。
- `DefaultAgentRuntime.decide()` 返回结构升级为 `{ policy, decisions }`。
- 更新精确 `toEqual` 测试，改为断言关键字段，避免后续扩展导致测试脆弱。
- 把价格咨询、预约服务、商品查询、问候、身份问题先映射成有限 skill/action，不做无限开放枚举。

验收标准：

- 同一用户句子在不同 state 下能得到不同 `PolicyDecision.reasonCodes`。
- 工具权限来自 `policy.allowedTools` 和 `ToolPolicy` 双重约束。
- LLM fallback 只能消费 `PolicyDecision`，不能绕过策略。

### 阶段 7：工具输出契约与 Renderer 分离

目标：让工具返回事实，最终话术由 Renderer 统一生成。

实施任务：

- 逐步废弃“工具直接返回最终 `reply`”作为主路径，保留兼容期。
- 工具输出约定为 `facts`、`status`、`errorCode`、`suggestedTemplates`、`raw`，避免外部 HTTP tool 决定最终客服话术。
- `ResponseRenderer.render()` 接收 `context`、`policy`、`facts`、`template`、`constraints`。
- `formatProductReply` 从 Tool 逐步下沉为 Renderer capability 或模板 renderer。
- tenant HTTP tool 的 `replyField` 标记为 legacy，新增 `factsMapping` 或 `outputMapping` 配置。

验收标准：

- 新 Flow 不依赖工具 `reply` 也能生成自然回复。
- 旧 Flow 仍兼容，但事件里能标记 `legacyToolReplyUsed=true`。
- Renderer 统一执行“不说自己是 AI、不承诺未授权优惠、不暴露内部错误”的约束。

### 阶段 8：Flow DSL 与后台配置扩展

目标：把 action、工具权限和风格约束变成可配置但可校验的元数据。

实施任务：

- 扩展 `flowStateDefinitionSchema` 可选字段：`action`、`allowedTools`、`style`、`constraints`、`riskLevel`。
- 更新 Admin `contracts.ts`、Flow YAML 校验、Flow 编辑示例。
- 不要求历史 Flow 补字段；缺省时由 `PolicyRuntime` 推导。
- Tool 管理页新增风险说明、敏感字段说明、是否允许客户可见结果等字段。
- 对 tenant HTTP tool 增加更严格的 endpoint 校验策略，至少禁止非 HTTP(S) 协议和空 host。

验收标准：

- 新 DSL 字段可选且向后兼容。
- 后台保存非法 action / riskLevel 会被校验拦截。
- 工具权限策略可以同时读 policy、Flow metadata、tool metadata。

### 阶段 9：可观测性与回放增强

目标：让每轮对话可以解释“为什么这么回、为什么调这个工具、为什么拒绝工具”。

实施任务：

- 增加每轮 `turnId`、`decisionId`、`toolCallId` 到事件 payload。
- 事件顺序建议固定为 `message_received -> state_updated -> policy_decided -> tool_called/tool_denied/tool_completed/tool_failed -> policy_decided(after_tool) -> reply_sent`。
- 后台事件回放增加过滤项：状态、策略、工具、回复。
- 对测试页展示本轮 action、命中 intent、activeFlow、被调用工具和降级原因。

验收标准：

- 单轮测试消息能在后台完整追踪策略链路。
- 工具失败和策略拒绝可被运营人员理解，不需要看服务端日志。

## 风险与防护

- 工具权限误拦截：第一段默认允许当前已注册或 active 的工具，先拒绝未知和明显无效配置，避免破坏业务 Flow。
- 工具异常吞没根因：对客户返回安全降级，但事件 payload 保留受控错误码和短错误信息，禁止记录密钥、Authorization header、完整外部响应体。
- 状态双写：第一段不要移动 active flow slot extraction，避免同一槽位被 StateTracker 和 AgentRuntime 两次更新。
- 话术突变：`collectCustomerLastName` 按租户设置启用，但默认建议保持运行时当前不主动收集，避免突然改变线上客服风格。
- DSL 兼容：第二段新增字段必须全部可选，旧 Flow 不迁移也能运行。

## 验证计划

每个第一段阶段完成后至少执行：

- `npm run build`
- `npm run test:run`
- `npm run test:run -- test/runtime-service.test.ts test/tool-execution.test.ts test/agent-runtime.test.ts`

涉及 Admin 合约或页面时追加：

- `pnpm --filter convo-admin typecheck`
- `pnpm --filter convo-admin build`

新增回归用例：

- 未知工具被拒绝并返回安全降级。
- tenant HTTP tool 配置错误不会让 `handleMessage()` reject。
- 工具执行失败写入 `tool_failed`。
- 工具被拒绝写入 `tool_denied`。
- `collectCustomerLastName=true` 时会启用通用称呼收集，`false` 时保持不追加。
- 工具结果写入状态后能产生 `policy_decided(after_tool)`。
- 旧商品查询 Flow 仍能通过 `formatProductReply` 返回商品信息。

## 实施顺序建议

1. 先做阶段 1 和对应测试，修正运行时与后台话术设置不一致。
2. 再做阶段 2，优先解决工具安全和异常隔离。
3. 然后做阶段 3，保守引入工具后 Final Policy Check。
4. 最后做阶段 4，把 action 和策略事件补上，为第二段重构铺路。
5. 第二段必须在第一段稳定后执行，每个阶段保持端到端测试可通过。

## 给实现者的注意事项

- 只做最小正确改动，不要在第一段重写 `DefaultAgentRuntime`。
- 不要删除工具 `reply` 兼容路径，先通过事件标记 legacy 使用。
- 不要把 LLM 引入工具选择或流程控制。
- 新增注释使用中文，只解释设计意图。
- 若实现阶段需要记录 `operations-log.md`，按项目全局规范追加操作结果；本规划阶段不修改该文件。
