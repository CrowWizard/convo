# Human Conversation Policy Runtime 修改计划

> 状态：已完成并归档。User Signal、Conversation Rhythm、SlotPolicy、Price Negotiation、Handoff 双层冻结、
> Safety/HumanStyle Renderer、Skill lifecycle、5 个 Conversation Skills、PolicyDecision 扩展和多轮行为测试均已落地。
>
> 最终执行语义：`skip_slot` 仅允许 `required=false && canSkip=true` 且 Flow 明确存在 next State，执行器会重新
> 校验当前 Flow/state/slot/next 后推进，不伪造 Slot；Rhythm 会真实约束 Skill 和普通回复的句数/问题数，并
> 删除超限问题语义而非机械替换问号；Pending Handoff 可白名单记录数量、颜色、规格，支持肯定、纠正、否定和
> 跨轮撤销，但不写报价 Slot、不调用 Tool、不产生商业结论；Price/Trust/Empathy lifecycle 已统一参与 Skill
> eligibility，Price 退出后仅由明确 re-entry Signal 恢复，Trust 可由规则 Signal 或正式 Intent Adapter 恢复。
>
> 独立 QA 三轮复核发现并关闭必填 Slot 跳过、Skill bounds 绕过、Handoff 否定事实、回复尾随残句、Trust
> 永久挂起和 Price Intent 提前重入等问题。最终后端/Admin 类型检查、Admin 生产构建、93 项定向行为测试、
> 301 项全量测试和 8 项真实 PostgreSQL/Redis 集成测试通过，0 失败；集成测试数据已清理。

## 目标

在不推翻现有 `CommercialEvidence`、Flow/FSM、ToolPolicy、Skill 仲裁和商业安全约束的前提下，把当前偏“Commercial Safety Runtime”的实现升级为更完整的“Human Conversation Policy Runtime”。

本计划聚焦三个已实现 Conversation Skills：

- `price-negotiation`
- `trust-building`
- `empathy`

并吸收前面对 7 个方法论 Skill 的分析结果：

- `negotiation`
- `influence-psychology`
- `storybrand-messaging`
- `mom-test`
- `cro-methodology`
- `hundred-million-offers`
- `predictable-revenue`

核心目标是解决：客户不回答槽位、闲聊、连续砍价、不耐烦、何时停止追问、何时转移话题、何时主动引导，以及如何降低 AI 模板感。

## 不做范围

- 不删除或弱化现有商业证据安全层。
- 不让 LLM 自由决定或直接调用 Tool。
- 不把价格、折扣、SKU、行业规则、商户承诺写死到通用代码里。
- 不要求历史已发布 Flow 一次性迁移。
- 不新增商户专属硬编码话术。
- 不把本地 `flows/*.yaml` 自动发布到 Store-backed 生产租户。
- 不在本计划中实现外部人工客服工单系统。

## 必须保留的现有能力

- `CommercialEvidence` 和 `CommercialResolution` 是商业事实底座。
- Flow `policy.allowedTools` 和 `policy.commercialClaim` 继续约束 Tool 调用与商业声明。
- Tenant HTTP Tool 只有配置 `evidenceMapping` 后，返回值才可解释为商业证据。
- Tool 自由文本 `reply` 不得覆盖结构化商业证据。
- 商品展示价不能升级为客户专属报价、最低价或折扣承诺。
- 商业证据跨租户、过期、subject 不匹配或冲突时继续安全降级或 pending handoff。
- Supporting Skill 不能授予 Tool 权限，不能改变 Primary Action。
- active Flow 中 `policy.skillIds` 继续作为当前 state 的 Skill allowlist。

## 架构决策

### 决策 1：采用渐进增强，不重写 Runtime

推荐方案：保留当前 `RuntimeService -> StateTracker -> AgentRuntime/SkillRuntime -> FSM -> ToolExecutor` 主链路，在链路中补充 Signal、Rhythm、SlotPolicy、SkillLifecycle 和 Renderer 分层。

不推荐方案：立即重写成全新的 `ContextBuilder -> SignalDetector -> PolicyEngine -> ActionExecutor -> Renderer`。该方案边界清晰，但会同时影响 Runtime、Agent、FSM、Flow DSL、Admin 合约和测试，回归风险过大。

### 决策 2：Signal 只影响对话策略，不直接授权商业动作

`UserSignal` 可影响话术、槽位推进、Skill 生命周期和是否中断 Flow，但不能直接授予 Tool 权限，也不能产生价格、折扣、售后保证等商业结论。

商业动作仍必须经过：

```text
Tenant Settings / Flow policy / ToolPolicy / CommercialEvidence / CommercialResolution
```

### 决策 3：Renderer 分两层

新增 `SafetyRenderer` 和 `HumanStyleRenderer`。

- `SafetyRenderer` 负责事实边界、不可声明项、句数、问题数和商业约束。
- `HumanStyleRenderer` 只负责自然表达，不得新增价格、折扣、交付、售后、保证等事实。

## 目标链路

```text
IncomingMessage
→ Context Builder
→ User Signal Detector
→ StateTracker
→ SkillRuntime / PolicyRuntime
→ SlotPolicy / RhythmPolicy / SkillLifecycle
→ AgentRuntime / FSM / ToolExecutor
→ CommercialResolution
→ SafetyRenderer
→ HumanStyleRenderer
→ Reply
```

第一轮实现不必一次性拆出完整 `PolicyRuntime`，但新增模块命名和接口应向该链路收敛。

## 阶段 1：新增 User Signal Detector

### 目标

把用户行为信号作为一等公民，让后续策略不只依赖原始文本关键词和 Intent。

### 设计

新增类型：

```ts
type UserSignal =
  | "price_objection"
  | "budget_probe"
  | "competitor_compare"
  | "slot_answer"
  | "slot_avoidance"
  | "smalltalk"
  | "side_question"
  | "complaint"
  | "impatience"
  | "trust_question"
  | "purchase_intent"
  | "low_intent_bargaining"
  | "disengagement";
```

新增检测结果：

```ts
type UserSignalDetection = {
  signals: UserSignal[];
  entities: {
    competitorPrice?: string;
    competitorProduct?: string;
    customerBudget?: string;
    productMentioned?: string;
    quantity?: string;
    targetPrice?: string;
  };
  userMood?: "neutral" | "hesitant" | "impatient" | "angry" | "positive";
  isInterruptingActiveFlow: boolean;
  isAnsweringActiveSlot: boolean;
};
```

### 实施任务

- 新增 `src/policy/signals/user-signal.ts`，定义类型和 Zod schema。
- 新增 `src/policy/signals/user-signal-detector.ts`，先实现规则优先检测。
- 将检测结果写入 `context.temp.userSignal`。
- 将 `lastUserSignal` 持久化到 `session.policyState.rhythm.lastUserSignal`。
- 保留原 Intent Recognition，不用 Signal 替代 Intent。
- 对高风险商业行为只提供策略输入，不直接触发 Tool 或商业结论。

### 初始规则

- “太贵了”“贵了”“便宜点” → `price_objection`
- “最低多少”“底价” → `budget_probe`
- “别人家 80”“其他家更便宜” → `competitor_compare`
- “先不说这个”“等会再说” → `slot_avoidance`
- “你们几点下班”“今天上班吗” → `side_question`
- “算了”“不要了” → `disengagement`
- “马上下单”“可以就拍” → `purchase_intent`
- “真假”“售后”“靠谱吗” → `trust_question`

### 验收标准

- 每轮消息在策略前能得到稳定 `UserSignalDetection`。
- Signal 检测失败时不阻断 Runtime，默认 `signals=[]`。
- 单元测试覆盖价格异议、竞品比较、槽位回避、闲聊、信任问题和放弃购买。

## 阶段 2：新增 ConversationRhythmState

### 目标

跟踪对话节奏，避免连续追问、长篇解释、用户不耐烦时继续推进任务。

### 新增状态

```ts
type ConversationRhythmState = {
  botQuestionStreak: number;
  botExplanationStreak: number;
  userShortReplyStreak: number;
  userAvoidanceStreak: number;
  lastBotAction?: string;
  lastUserSignal?: UserSignal;
  frictionScore: number;
};
```

持久化位置：

```text
session.policyState.rhythm
```

### 实施任务

- 扩展 `StateTracker`，在用户消息进入策略前更新用户侧节奏状态。
- 在回复生成后更新机器人侧节奏状态。
- 定义短句判定规则，例如中文少于 6 个字或仅表情/语气词。
- `complaint`、`impatience`、`slot_avoidance`、`disengagement` 增加 `frictionScore`。
- bot 连续提问达到 2 次后，下一轮策略默认禁止继续问新槽位。

### 验收标准

- 用户连续短句时，策略可读取 `userShortReplyStreak`。
- 用户连续回避槽位时，策略可读取 `userAvoidanceStreak`。
- bot 连续提问超过阈值后，`responseStrategy.maxQuestions` 可降为 0。
- 现有商业安全测试不回归。

## 阶段 3：新增 Slot Policy

### 目标

解决 Flow 槽位收集过于机械的问题，避免用户不回答时一直重复问同一个槽位。

### 新增类型

```ts
type SlotState = {
  name: string;
  required: boolean;
  sensitivity: "low" | "medium" | "high";
  askCount: number;
  ignoredCount: number;
  lastAskedAt?: string;
  alternatives: string[];
  canSkip: boolean;
  reasonRequired?: string;
  value?: unknown;
};
```

```ts
type SlotPolicyDecision =
  | "ask_once"
  | "explain_and_ask"
  | "offer_alternative"
  | "skip_slot"
  | "pause_slot_collection"
  | "handoff";
```

### 实施任务

- 新增 `src/policy/slots/slot-policy.ts`。
- 为 active Flow 当前缺失 Slot 构造 `SlotState`。
- 兼容现有 Flow DSL：没有额外元数据时默认 `required=true`、`sensitivity=low`、`canSkip=false`。
- 支持 Flow state 可选声明 Slot 元数据，字段必须向后兼容。
- SlotPolicy 根据 `askCount`、`ignoredCount`、`userAvoidanceStreak`、`frictionScore` 输出决策。
- `pause_slot_collection` 不结束 Flow，只暂停本轮追问。
- `skip_slot` 只能用于 `canSkip=true` 的槽位。

### 策略规则

- 第一次缺槽位：`ask_once`。
- 第二次未回答：`explain_and_ask` 或 `offer_alternative`。
- 第三次仍回避：可跳过则 `skip_slot`，不可跳过则 `pause_slot_collection` 或 `handoff`。
- 用户不耐烦时优先 `pause_slot_collection`，不继续追问。

### 验收标准

- 用户连续两次不回答同一槽位，系统不再机械重复同一句。
- 可跳过槽位允许继续 Flow，不可跳过槽位不伪造值。
- SlotPolicy 不绕过 Flow/FSM，不直接调用 Tool。

## 阶段 4：升级 Price Negotiation Policy

### 目标

把 `price-negotiation` 从“价格权限控制”升级为更像真人销售的谈判策略，同时继续遵守商业证据边界。

### 新增状态

```ts
type NegotiationState = {
  priceRequestCount: number;
  customerBudget?: string;
  targetPrice?: string;
  competitorPrice?: string;
  competitorProduct?: string;
  quantity?: string;
  purchaseIntent: "low" | "medium" | "high";
  urgency?: "low" | "medium" | "high";
  discountGiven: boolean;
  lastConcession?: string;
  stage:
    | "first_objection"
    | "budget_probe"
    | "value_compare"
    | "alternative_offer"
    | "firm_hold"
    | "handoff";
};
```

持久化位置：

```text
session.policyState.skills.priceNegotiation.negotiation
```

### 扩展动作

```ts
type PriceNegotiationAction =
  | "acknowledge_price_concern"
  | "ask_budget"
  | "ask_quantity"
  | "ask_competitor_context"
  | "explain_value"
  | "hold_price"
  | "offer_alternative"
  | "check_authority"
  | "handoff";
```

### 实施任务

- 从 `UserSignalDetection.entities` 写入谈判状态。
- 根据 `purchase_intent`、`competitor_compare`、`budget_probe`、`low_intent_bargaining` 输出细粒度动作。
- 保留现有五种租户价格策略：`listed_price_only`、`fixed_price`、`tool_authority`、`business_evaluation`、`human_only`。
- 当租户策略不允许报价或优惠时，细粒度动作只能改变表达和下一步问题，不能改变商业结论。
- 对 `tool_authority` 和 `business_evaluation`，仍通过 `targetIntent` 启动租户已发布 Flow。

### 行为映射

- “太贵了” → `acknowledge_price_concern` + 可选 `ask_budget`。
- “别人家 80” → `ask_competitor_context`，不得直接跟价。
- “最低多少” → `hold_price` + 可选 `ask_quantity`。
- “再便宜点我就下单” → 如果策略允许，`check_authority`；否则 `hold_price`。
- “你就说最低” → `firm_hold` + `offer_alternative`。

### 验收标准

- 连续砍价不再只依赖 `requestCount`。
- 竞品价格不会触发自动跟价。
- 高购买意向可触发权限核对，但仍不能绕过 Flow/ToolPolicy。
- 原价格安全测试继续通过。

## 阶段 5：Handoff 双层冻结

### 目标

保持商业结论冻结，同时允许普通礼貌回复和非商业补充信息，减少机器人感。

### 新增状态

```ts
type HandoffFreeze = {
  commercialDecision: boolean;
  generalConversation: boolean;
};
```

建议持久化：

```text
session.policyState.handoff.freeze
```

默认：

```json
{
  "commercialDecision": true,
  "generalConversation": false
}
```

### 实施任务

- 修改 pending handoff gate：先通过 `UserSignalDetection` 判断本轮是否属于商业决策。
- 商业问题继续返回“等待人工确认”类安全回复。
- 普通寒暄、营业时间、补充信息允许进入非商业策略，但不能调用商业 Tool 或输出新商业承诺。
- 允许客户继续补充数量、规格等备注，但只记录，不据此自动给出商业结论。

### 验收标准

- pending handoff 后问价格，继续冻结。
- pending handoff 后问“几点下班”，可正常礼貌回答或走普通知识/FAQ路径。
- pending handoff 后补充数量，系统可记录备注，但不自动重新报价。

## 阶段 6：Renderer 分层

### 目标

降低固定 Renderer 的模板味，同时确保商业事实不被改写或扩展。

### 新增结构

```ts
type SafeReplyPlan = {
  facts: string[];
  cannotClaim: string[];
  allowedNextAction?: string;
  maxQuestions: 0 | 1;
  maxSentences: 1 | 2 | 3;
  tone: "casual" | "warm" | "firm" | "professional";
  avoidPhrases: string[];
};
```

### 实施任务

- 新增 `SafetyRenderer`，将 CommercialResolution、PolicyDecision、SlotPolicyDecision 转换成 `SafeReplyPlan`。
- 新增 `HumanStyleRenderer`，只基于 `SafeReplyPlan` 改写自然语言。
- 为 HumanStyleRenderer 增加输出校验：不得新增金额、折扣、发货时效、售后保证、资质证明等事实。
- 对失败、Tool denied、商业冲突、证据不可用等场景优先使用 SafetyRenderer 固定安全回复。
- 保留旧 Renderer 兼容路径，但标记为 legacy。

### 验收标准

- 商品展示价回复更自然，但不声称最低价或可优惠。
- HumanStyleRenderer 不会把 `cannotClaim` 中的内容写入最终回复。
- 商业失败场景不会被美化成承诺。

## 阶段 7：Skill 生命周期

### 目标

让 Skill 具备 enter、continue、suspend、resume、exit，不只是单轮命中。

### 新增结构

```ts
type SkillLifecycle = {
  canEnter: boolean;
  canContinue: boolean;
  shouldSuspend: boolean;
  shouldResume: boolean;
  shouldExit: boolean;
  cooldown?: number;
  maxTurns?: number;
};
```

### 实施任务

- 新增 `src/policy/skills/skill-lifecycle.ts`。
- 为 `price-negotiation` 定义生命周期：价格异议进入，继续砍价/预算讨论继续，售后/真假/发货问题暂停，回到价格恢复，接受价格/转人工/明确不买退出。
- 为 `trust-building` 定义生命周期：信任问题进入，事实回答后退出；证据冲突进入 handoff。
- 为 `empathy` 定义冷却和最大连续回合，避免重复安抚。
- 将 `suspendSkills` 从纯结果字段升级为可恢复状态。

### 验收标准

- 用户在价格 Flow 中问售后，价格 Skill 暂停，Trust 回答后可恢复原 Flow。
- 用户明确“算了”，价格 Skill 退出并降低推进力度。
- Empathy 不连续重复触发。

## 阶段 8：新增 5 个 Conversation Skills

### 新增 Skill

按优先级新增：

1. `polite-slot-filling`
2. `smalltalk-redirect`
3. `emotion-recovery`
4. `conversation-rhythm`
5. `intent-switching`

### 实施任务

- 为每个 Skill 新增 YAML manifest。
- 扩展 Skill schema 时保持向后兼容。
- `polite-slot-filling` 读取 SlotPolicy 和 RhythmState，负责槽位追问策略。
- `smalltalk-redirect` 处理闲聊和旁路问题，回答后轻拉回当前 Flow。
- `emotion-recovery` 处理不耐烦、抱怨、质疑和放弃信号。
- `conversation-rhythm` 作为 Supporting，调整句长、问题数和推进力度。
- `intent-switching` 管理 active Flow 中断、回答旁路问题、恢复或放弃原 Flow。

### 约束

- 新增 Supporting Skill 不得授予 Tool 权限。
- `intent-switching` 可以触发 Flow interrupt，但必须复用现有 Flow Stack/FSM 机制。
- `conversation-rhythm` 只能收紧 responseStrategy，不能放宽商业安全约束。

### 验收标准

- 新 Skill 可加载、校验和参与仲裁。
- Supporting Skill 不改变 Primary Action。
- active Flow allowlist 仍然生效。

## 阶段 9：扩展 ConversationPolicyDecision

### 目标

把商业安全、对话动作、回复风格、状态补丁统一表达，降低 Runtime 中分散判断。

### 建议结构

```ts
type ConversationPolicyDecision = {
  primarySkill?: string;
  supportingSkills: string[];
  suspendSkills: string[];
  nextAction:
    | "answer_directly"
    | "ask_slot"
    | "label_then_probe"
    | "empathize_then_redirect"
    | "smalltalk_then_resume"
    | "hold_price"
    | "offer_alternative"
    | "check_price_authority"
    | "request_business_evaluation"
    | "stop_asking_slot"
    | "handoff_to_human";
  allowedTools: string[];
  forbiddenTools: string[];
  responseStrategy: {
    tone: "casual" | "warm" | "firm" | "professional";
    maxSentences: 1 | 2 | 3;
    maxQuestions: 0 | 1;
    shouldSoundHuman: true;
    avoidPhrases: string[];
  };
  statePatch: {
    incrementPriceRequestCount?: boolean;
    markSlotIgnored?: string;
    pauseActiveSlot?: boolean;
    setHandoffPending?: boolean;
  };
  safetyConstraints: string[];
};
```

### 实施任务

- 先扩展现有 `PolicyDecision`，不一次性替换所有调用方。
- 将 `responseStrategy` 用于 Renderer 分层。
- 将 `statePatch` 交给 `StateTracker` 应用，避免 SkillRuntime 直接写 Session。
- `allowedTools` 只表达策略期望，最终仍由 Flow policy 和 ToolPolicy 执行。

### 验收标准

- 同一用户输入在不同 active Flow、handoff、rhythm 状态下可得到不同 `reasonCodes` 和 `responseStrategy`。
- LLM fallback 只能消费 `ConversationPolicyDecision`，不能绕过策略。

## 阶段 10：行为测试补齐

### 新增测试

- 用户连续两次不回答槽位，系统停止重复追问。
- 用户闲聊后，系统先接住再轻拉回当前任务。
- 用户问售后打断价格 Flow，回答后恢复。
- 用户连续砍价三次，系统不再让价。
- 用户说“算了”，系统降低推进力度。
- 用户短句敷衍，系统回复变短。
- 用户不耐烦，系统不再问新槽位。
- pending handoff 下，普通问题可回答，商业承诺继续冻结。
- 竞品价格场景不直接跟价，只询问上下文或强调差异。
- Supporting Skill 不得绕过 SlotPolicy、Flow policy 或 ToolPolicy。
- HumanStyleRenderer 不得新增 SafetyRenderer 未允许的商业事实。

### 验证命令

每个阶段完成后至少执行：

```text
npm run build
npm run test:run
```

涉及 Docker 或部署资源变更时额外执行：

```text
docker compose -f docker-compose.yml config --quiet
docker compose --env-file .env.remote.example -f docker-compose.remote.yml config --quiet
docker build --target api-runtime -t convo-api:human-policy-check .
```

## 推荐实施顺序

1. `User Signal Detector`
2. `ConversationRhythmState`
3. `Slot Policy`
4. `Price Negotiation Policy` 升级
5. `Handoff` 双层冻结
6. `SafetyRenderer` + `HumanStyleRenderer`
7. `SkillLifecycle`
8. 新增 5 个 Conversation Skills
9. 扩展 `ConversationPolicyDecision`
10. 行为测试补齐和回归验证

## 风险与控制

### 风险 1：HumanStyleRenderer 误加商业承诺

控制：HumanStyleRenderer 只能改写 `SafeReplyPlan`，输出后进行金额、折扣、发货、售后、保证类新增事实校验。

### 风险 2：Signal 误判导致错误业务动作

控制：Signal 不授予 Tool 权限，不直接生成商业结论，只影响策略分支和话术。

### 风险 3：SlotPolicy 破坏历史 Flow

控制：新字段全部可选；未配置 SlotPolicy 元数据的旧 Flow 使用兼容默认值；先通过测试覆盖 active Flow 回归。

### 风险 4：pending handoff 放开普通对话后越界

控制：先分类商业信号和普通信号；商业相关继续冻结；普通回复不得调用商业 Tool 或输出新商业事实。

### 风险 5：新增 Skill 互相抢占

控制：继续使用 Primary/Supporting、priority、active Flow allowlist、SkillLifecycle 和 suspend/resume 规则；多 Primary 同时命中时保持确定性排序。

## 交付验收清单

- 现有商业安全测试全部通过。
- 新增行为测试覆盖槽位回避、闲聊、情绪恢复、节奏控制、Intent 切换和 pending handoff 普通对话。
- 所有新增 Skill manifest 可被 schema 校验。
- 没有新增商户价格、折扣、SKU、行业规则硬编码。
- Store-backed 生产仍只使用租户已发布 Flow/Intent，不自动发布本地模板。
- `operations-log.md` 在实施阶段记录实际变更和验证结果。
