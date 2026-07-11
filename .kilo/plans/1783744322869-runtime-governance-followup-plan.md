# Runtime Policy State Governance 后续收敛计划

## 背景

本计划基于旧计划 `.kilo/plans/1783584538265-runtime-policy-state-governance.md`、当前代码和刚完成的 Human Conversation Policy Runtime 改造结果生成。

旧计划分两段：

- 第一段：基于现有实现的兼容增强。
- 第二段：面向可维护性的结构改造。

当前代码已经额外引入了 `UserSignalDetector`、`ConversationRhythmState`、`SlotPolicy`、`SafetyRenderer`、`HumanStyleRenderer`、`SkillLifecycle`、新增 Conversation Skills 和扩展 `PolicyDecision`。因此第二段不能照旧执行，否则会重复建设边界；应改为在现有新模块上收敛。

## 第一段完成度检查

### 阶段 1：状态先行与对话设置补齐

状态：基本完成。

已完成：

- 已有 `src/runtime/state-tracker.ts`。
- `RuntimeService.handleMessage()` 在 `agent.decide(context)` 前调用 `stateTracker.update()`。
- `collectCustomerLastName` 已从租户 settings 读取，默认保持 `false`。
- 状态变更会记录 `state_updated`。
- 测试覆盖 `collectCustomerLastName=true` 的称呼收集。

未完全完成或需收敛：

- `StateTracker` 已承担较多 Human Conversation 状态，但 active flow slot extraction 仍在 `DefaultAgentRuntime`，属于旧计划允许保留的兼容状态。
- `session metadata 更新`没有形成独立清晰职责；当前 `metadata` 主要在 `createSessionState()` 与 conversationId 处写入。
- `StateTracker` 与 `ToolExecutor` 都会写 `context.temp.toolResults`，状态所有权还不够单一。

### 阶段 2：工具权限审批与失败隔离

状态：完成。

已完成：

- 已有 `src/tools/tool-policy.ts`，包含 `ToolPolicy`、`ToolPermissionDecision`、`DefaultToolPolicy`。
- `RuntimeServiceDependencies.toolPolicy` 可注入，容器使用 `DefaultToolPolicy`。
- `executeToolStep()` 调用 `toolPolicy.canExecute()`。
- 被拒工具写入 `tool_denied`，失败工具写入 `tool_failed`。
- `tool_called` 只在权限通过后记录。
- tenant HTTP endpoint 空值、非法协议、空 host 会被拒绝。

需保留：

- 当前默认策略允许 registered tool 与 active tenant tool，这是旧计划第一段的兼容设计。

### 阶段 3：工具结果入状态与 Final Policy Check

状态：部分完成。

已完成：

- 工具执行后调用 `StateTracker.applyToolResults()`。
- 已有 `checkToolResultForReply()`。
- 工具失败、失败结果、疑似异常文本会安全降级。
- legacy tool reply 会记录 `policy_decided(after_tool)`，包含 `legacyToolReplyUsed=true`。
- 商业 Tool 结果走 `CommercialEvidence` 与 `SafetyRenderer`，不会让工具自由文本覆盖结构化商业证据。

未完成或需修正：

- 非商业工具 `reply` 仍只经过 `checkToolResultForReply()` 的敏感错误正则检查，没有进入 `SafetyRenderer/HumanStyleRenderer` 的统一 plan 校验。
- `ToolExecutor` 仍直接写 `context.temp.toolResults` 并应用 output mappings，`StateTracker.applyToolResults()` 又写一次 temp；状态写入职责没有完全收敛。
- tenant HTTP `replyField` 仍是兼容路径，未在工具定义、事件或后台 UI 中明确标记为 legacy 配置。
- 工具输出契约仍以任意对象为主，没有统一 `facts/status/errorCode/raw` 结构。

### 阶段 4：Action 标准化最小落地

状态：完成并扩展。

已完成：

- 已有 `src/runtime/conversation-action.ts`。
- `policy_decided` 事件已记录 `stage/action/activeFlow/allowedTools` 等。
- `PolicyDecision` 与 `ConversationAction` 已因 Conversation Skills 扩展到价格、信任、节奏和 handoff 相关动作。

需收敛：

- `policy_decided` 事件缺少稳定 `turnId/decisionId`，后续可观测性仍不足。
- 事件顺序尚未用测试固定为旧计划中建议的完整链路。

## 第二段原计划按当前代码的修订结论

### 原阶段 5：拆出 Runtime Pipeline 边界

原计划需要修改。

当前已有：

- `StateTracker`
- `SkillRuntime`，实际承担部分 `PolicyRuntime`
- `SafetyRenderer` / `HumanStyleRenderer`
- `ToolPolicy`
- `DefaultAgentRuntime` 仍承担 active flow、intent、skill、fallback 混合决策
- `RuntimeService` 仍承担上下文加载、pending handoff gate、tool loop、action 执行、事件记录、reply 渲染、flow completion 等职责

新方向：

- 不再新增一套和 `SkillRuntime` 平行的重型 `PolicyRuntime`。
- 应先定义薄接口适配：`PolicyRuntime` 由 `DefaultAgentRuntime` 或包装器实现，返回 `{ policy, decisions }`。
- 拆 `RuntimeService` 时优先抽：`ContextBuilder`、`ActionExecutor`、`ToolLoop`、`ResponseRenderer`、`EventRecorder`。
- `StateTracker`、`SafetyRenderer`、`HumanStyleRenderer` 保留为现有资产，不重建。

### 原阶段 6：PolicyDecision 与 ConversationAction 正式化

原计划大部分已完成，但需调整验收。

当前已有：

- `PolicyDecision` 类型。
- `AgentDecision` 与 `AgentPlan { decisions, policy }`。
- `DefaultAgentRuntime.decide()` 可返回 policy。
- LLM fallback 接收 policy。

仍需补：

- 明确 `PolicyDecision.allowedTools` 的含义：它现在主要是 Skill 期望，不是最终 Tool 授权来源。
- 最终 Tool 授权实际来自 Flow state `policy.allowedTools` + `ToolPolicy`。新计划应保持这一点，不强行改成 `PolicyDecision.allowedTools` 授权工具。
- `statePatch` 已有基础应用，但还缺统一 schema/测试覆盖所有 patch 字段。

### 原阶段 7：工具输出契约与 Renderer 分离

原计划需要保留，但顺序要后移到 ToolLoop/ResponseRenderer 之后。

当前已有：

- 商业证据结果由 `SafetyRenderer` 渲染。
- Policy deterministic reply 已可通过 `SafetyRenderer.planPolicyReply()` 和 `HumanStyleRenderer`。
- legacy tool reply 已记录 `legacyToolReplyUsed=true`。

仍需补：

- 非商业工具 reply 进入 renderer plan。
- `formatProductReply` 仍是 Tool，不是 Renderer capability。
- tenant HTTP `replyField` 未标记为 legacy，也没有 `factsMapping/outputMapping` 替代。
- 工具输出没有统一事实契约。

### 原阶段 8：Flow DSL 与后台配置扩展

原计划需要重写字段位置。

当前 Runtime Flow DSL 已有：

- state-level `policy.skillIds`
- state-level `policy.allowedTools`
- state-level `policy.commercialClaim`
- state-level `policy.subjectKeySlot`
- state-level `slotPolicy`

但 Admin contract 仍落后：

- `admin/src/lib/contracts.ts` 的 `flowStateDefinitionSchema` 不支持 `policy` 和 `slotPolicy`。
- 未支持 `action/style/constraints/riskLevel`。
- Flow 编辑示例未同步这些字段。

新方向：

- 先同步 Admin contract 与 Runtime 已支持字段，避免后台误判合法 Flow。
- 再增加可选 `policy.action`、`policy.style`、`policy.constraints`、`policy.riskLevel`。
- 不建议在 state 根级增加 `allowedTools`，应继续放在 `state.policy.allowedTools`，与当前 Runtime 保持一致。

### 原阶段 9：可观测性与回放增强

原计划仍未完成，应保留。

当前已有：

- 事件类型包含 `state_updated`、`policy_decided`、`tool_denied`、`tool_failed`。
- Admin 会话页可显示事件 JSON，并有基础过滤。

仍需补：

- 没有 `turnId/decisionId/toolCallId`。
- 事件 payload 没有稳定关联 ID。
- 事件顺序没有测试固定。
- Admin 事件过滤只有 `message/intent/flow/tool`，没有 `state/policy/reply` 分类。
- 测试页没有展示本轮 action、reasonCodes、activeFlow、工具降级原因。

## 新实施计划

### 阶段 A：完成第一段遗留收敛

目标：不改变用户可见行为，清理第一段中“实现了但边界不清”的点。

任务：

1. 收敛工具结果状态所有权。
   - 保留 `ToolExecutor.execute()` 只负责执行工具和返回结果。
   - 将 `context.temp.toolResults` 写入和 output mappings 应用集中到 `StateTracker.applyToolResults()` 或一个明确的 `ToolResultStateApplier`。
   - 如果为降低风险暂不搬迁，至少新增注释和测试证明双写不会产生不一致。
2. 让非商业工具 `reply` 也进入 renderer plan。
   - 新增 `SafetyRenderer.planToolReply()` 或 `ResponseRenderer.renderToolReply()`。
   - `checkToolResultForReply()` 不再直接返回工具 reply，而是先生成 safe plan，再经 `HumanStyleRenderer` 校验。
   - 保持 `legacyToolReplyUsed=true`，不改变旧 Flow 输出。
3. 标记 tenant HTTP `replyField` 为 legacy。
   - 事件 payload 中对来自 tenant HTTP `replyField` 的回复记录 `legacyToolReplySource: "tenant_http_replyField"`。
   - 后台 Tool 页面展示 `replyField` 为兼容字段，不推荐新工具使用。
4. 补测试。
   - 非商业工具 reply 经过 renderer 后仍兼容旧回复。
   - 工具 reply 中新增金额/折扣/保证类未授权事实时被拦截或降级。
   - output mapping 与 `StateTracker.applyToolResults()` 不出现重复/不一致状态。

验收：

- `npm run build` 通过。
- `npm run test:run` 通过。
- 现有商品查询、tenant HTTP tool、商业证据测试不回归。

### 阶段 B：按当前模块重写 Runtime Pipeline 边界

目标：让 `RuntimeService` 变薄，但不重写业务策略。

任务：

1. 新增 `ContextBuilder`。
   - 负责 tenant/session/user 加载、`createRuntimeContext()`、`UserSignalDetector.detect()`。
   - pending handoff 仍可在 `RuntimeService` 或后续 `PolicyRuntime` gate 中处理。
2. 新增 `ActionExecutor`。
   - 迁移 `executePlan()`、`executeDecision()`、`startFlow()`、`interruptFlow()`、`continueFlow()`、`resumeFlow()`、`clearActiveFlow()`。
   - `ActionExecutor` 不做策略判断，只执行 `AgentDecision`。
3. 新增 `ToolLoop`。
   - 迁移 `runActiveFlow()` 和 `executeToolStep()`。
   - 保留 FSM/Flow 作为 ToolLoop 内部确定性执行器。
   - ToolLoop 依赖 `ToolPolicy`、`StateTracker`、`SafetyRenderer`。
4. 新增 `ResponseRenderer` 门面。
   - 包装 `SafetyRenderer` 和 `HumanStyleRenderer`。
   - 统一处理 policy reply、tool reply、commercial resolution、safe fallback。
5. 可选新增 `EventRecorder`。
   - 包装 `recordPolicyDecision()`、`recordStateUpdate()`、`recordToolPolicyDecision()`。
   - 为阶段 E 的关联 ID 做准备。
6. `RuntimeService.handleMessage()` 只保留编排。
   - 加载 context。
   - 记录 message。
   - state update。
   - policy/agent decide。
   - action execute。
   - bot rhythm update。
   - save session + reply event。

验收：

- `runtime.service.ts` 私有方法数量明显下降。
- `ActionExecutor`、`ToolLoop`、`ResponseRenderer` 有独立单测。
- 端到端测试保持通过。

### 阶段 C：正式化 PolicyDecision 语义

目标：消除 `PolicyDecision.allowedTools` 与 Flow policy allowedTools 的歧义。

任务：

1. 在 `PolicyDecision` 中重命名或补充语义字段。
   - 推荐新增 `requestedTools` 或 `policyRequestedTools`，保留 `allowedTools` 兼容。
   - 文档和事件中明确：最终工具授权仍由 Flow state `policy.allowedTools` + `ToolPolicy` 决定。
2. 为 `statePatch` 增加 Zod schema 或集中类型守卫。
   - 覆盖 `incrementPriceRequestCount`、`markSlotIgnored`、`pauseActiveSlot`、`setHandoffPending`。
   - `StateTracker.applyPolicyDecision()` 对未知 patch 保守忽略。
3. `recordPlanPolicyDecision()` 增加 response strategy 和 state patch 摘要。
   - 不记录敏感原文。
   - 记录 `reasonCodes`、`primarySkill`、`supportingSkills`、`statePatchKeys`。

验收：

- `policy_decided` 能解释策略为何改变状态。
- 工具授权边界在测试中明确：Skill 不能绕过 Flow policy / ToolPolicy。

### 阶段 D：Flow DSL 与 Admin 合约同步

目标：让后台可校验并编辑 Runtime 已支持和即将支持的 Flow policy 字段。

任务：

1. 同步 Admin `flowStateDefinitionSchema` 到 Runtime 已支持字段。
   - `slotPolicy`
   - `policy.skillIds`
   - `policy.allowedTools`
   - `policy.commercialClaim`
   - `policy.subjectKeySlot`
2. 新增可选 Flow policy 元数据。
   - `policy.action?: ConversationAction`
   - `policy.style?: { tone?: string; maxSentences?: number; maxQuestions?: number }`
   - `policy.constraints?: string[]`
   - `policy.riskLevel?: "low" | "medium" | "high"`
3. Runtime schema 与 Admin contract 保持一致。
   - 所有字段可选。
   - 旧 Flow 不配置时行为不变。
4. Flow 编辑示例增加包含 policy/slotPolicy 的样例。
5. Tool 管理页增加风险和客户可见字段说明。
   - 不要求本阶段重构工具执行。
   - 至少展示 tenant HTTP `replyField` 为 legacy。

验收：

- Admin 能保存/校验包含 `policy` 与 `slotPolicy` 的 Flow。
- 非法 `action/riskLevel` 被拦截。
- 旧 Flow 保存和发布不回归。
- 追加 `pnpm --filter convo-admin typecheck` 与 `pnpm --filter convo-admin build` 验证。

### 阶段 E：可观测性与回放增强

目标：让每轮消息可以解释状态、策略、工具和回复链路。

任务：

1. 增加每轮关联 ID。
   - `turnId`：每次 `handleMessage()` 生成并写入所有本轮事件 payload。
   - `decisionId`：每次 `policy_decided` 生成。
   - `toolCallId`：每次工具执行尝试生成，贯穿 `tool_called/tool_completed/tool_failed/tool_denied/after_tool policy_decided`。
2. 固定事件顺序并补测试。
   - `message_received`
   - `state_updated`（如有）
   - `policy_decided(before_action)`
   - `tool_called/tool_denied/tool_completed/tool_failed`（如有）
   - `state_updated`（工具结果，如有）
   - `policy_decided(after_tool)`（如有）
   - `reply_sent`
3. Admin 会话回放增强过滤。
   - 增加 `state`、`policy`、`tool`、`reply` 分类。
   - policy 事件摘要展示 `action/reasonCodes/primarySkill/allowedTools/legacyToolReplyUsed`。
4. 测试页展示本轮策略链路。
   - action
   - reasonCodes
   - activeFlow
   - called/denied tool
   - fallback reason

验收：

- 单轮测试消息可在后台看清完整链路。
- 工具失败和策略拒绝不需要看服务端日志也能理解。
- `npm run test:run`、admin typecheck/build 均通过。

## 实施顺序

1. 阶段 A：完成第一段遗留收敛。
2. 阶段 B：拆 Runtime Pipeline 边界。
3. 阶段 C：正式化 PolicyDecision 语义。
4. 阶段 D：同步 Flow DSL 与 Admin 合约。
5. 阶段 E：可观测性与回放增强。

## 风险与控制

- 风险：Pipeline 拆分改变对话行为。
  - 控制：先迁移代码位置，不改输出；每次迁移后跑端到端测试。
- 风险：Renderer 拦截旧工具 reply 导致商品查询回归。
  - 控制：先以兼容 plan 包裹旧 reply，新增高风险事实拦截只针对未授权金额/折扣/保证类新增事实。
- 风险：Admin contract 与 Runtime schema 不一致。
  - 控制：Runtime 和 Admin schema 同阶段修改，并用相同样例 Flow 校验。
- 风险：事件 payload 过大或泄露敏感信息。
  - 控制：关联 ID 和摘要字段可记录；不记录 Authorization、密钥、完整外部响应体。

## 验证命令

每阶段至少执行：

```text
npm run build
npm run test:run
git diff --check
```

涉及 Admin 合约或页面时追加：

```text
pnpm --filter convo-admin typecheck
pnpm --filter convo-admin build
```

涉及 Docker/部署资源时再追加 compose config 与镜像构建；本计划默认不涉及 Docker 资源。
