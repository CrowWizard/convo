# 店铺询盘分析

基于采集到的询盘聊天数据进行深度分析，输出客户意向、需求产品、来源国、产品热度、跟进优先级和建议行动。

**本技能聚焦“分析与洞察”，不做原始数据查询（`conversation-history.md` / `msg-history.md`）或简单字段筛选（`buyer-filter.md`），不生成可直接发送给买家的回复话术。**

---

## 工作流

### Step 1：账号权限检查

按 `prompt.md` 的账号合同确保本轮已执行一次 `workctl workflow chat-analysis resolve-id --output-file '<DELIVERY_ROOT_ABS>/resolvedId/account_identity.json' --format json`，然后读取该固定文件。当前身份、管理员权限和下挂账号范围只能取该文件的 `CURRENT_SELF_ALIID`、`CURRENT_ADMIN`、`otherMembers` 和 `hasOtherMembers`；后续不直接调用或解析 member list，也不重复执行 resolver。

- 仅当 `CURRENT_ADMIN == true` 时，当前登录账号才是管理员，继续 Step 2。
- `CURRENT_ADMIN == false` 时，当前登录的是子账号，不支持全店询盘分析。向用户返回提示后结束：

  > 当前登录的是子账号，店铺询盘分析需要主账号权限才能查看全店数据。请切换到主账号后重试，或联系主账号管理员获取分析报告。

**失败处理**：`resolve-id` 认证失败，或 `account_identity.json` 缺失、hash/字段校验失败时立即停止；不得用其他来源自行判断管理员身份，也不接受用户手工提供 ID 绕过门禁。告知用户“账号权限检查失败，无法确认当前账号是否为管理员”，建议稍后重试。

### Step 2：获取 Ready 数据

本技能不独立发明下载流程，只按 `msg-history.md` 准备一份同时包含 conversations 与 messages 的经校验 Ready dataset。

#### 2.1 准备 Ready 数据

1. 复用 Step 1 的 `account_identity.json`，并严格按 `conversation-history.md` 的账号选择规则确定本轮账号和北京时间范围：无下挂账号时直接使用当前账号，有下挂账号时按用户明确选择，未明确则询问一次。
2. 已有 Ready 数据只有在 `read-ready` 顶层 `request.scope`、`request.timeRange` 与本轮完全一致，且 `request.include.conversations=true`、`request.include.messages=true` 时才可复用。
3. 没有匹配 Ready 数据时，按 `msg-history.md` 执行一次 inline async `run`，只轮询同一任务，Ready 后至多执行一次 `read-ready`；不重提、不调用 retry、不使用底层 IM 接口兜底。
4. `scope.accountIds` 必须显式包含非空、唯一的纯数字 AliID 字符串。
5. `storeRoot` 是 CLI 默认 session 数据目录，通常位于 `~/.accio` 且在工作目录之外。Plugin 只把 async run 返回的精确 `storeRoot` 用于同一任务的 status，并把 Ready status 返回的 `storeRoot + readyManifestRef + readyToken` 原样传给 `read-ready`；后续 workctl consumer 与事实脚本统一使用返回的 `readyManifestFile + readyToken`，由 manifest 精确校验并读取同目录 artifacts。
6. `read-ready` 顶层 `provenanceStatus`、`terminalStatus`、`partial`、`warnings` 和 `failures` 是完整性状态的唯一续接依据；不能用 status 投影或 `read-ready.status` 覆盖。`provenanceStatus=legacy_missing` 时不得声称完整；`terminalStatus=partial_ready` 时必须继续消费 Ready，并在最终结果披露。

下载、校验或 Ready 文件合同获取失败时，披露本次失败并立即退出；不生成空报告，不换 ARID，不扩大范围，不主动重试。

失败数量固定为 `read-ready.failures.length`，失败原因只从同一回执的 `warnings` 和 `failures` 提取，不从 status stages、facts 或业务数据计数推测。`partial_ready` 不是阻塞状态：会话和消息实际非空时继续生成 compact、facts 并分析成功项；任一分析必需数据实际为 0 时，仍先披露失败数量（如有），再告知无数据并退出。

#### 2.2 生成 delivery 内可读视图并执行非空门禁

分别执行：

```bash
workctl workflow chat-analysis render-compact --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --artifact conversations --output-dir '<DELIVERY_ROOT_ABS/data 绝对路径>' --format json
```

```bash
workctl workflow chat-analysis render-compact --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --artifact messages --output-dir '<DELIVERY_ROOT_ABS/data 绝对路径>' --format json
```

只读取命令返回的 delivery 内精确 `compact_file`。CLI 返回的会话 `count` 和消息 `count`（本轮 `totalMessages`）是非空门禁：

1. 会话 `count=0`：告知“当前查询范围内未获取到可用于分析的会话数据”；若为 `partial_ready`，同时告知 `read-ready.failures.length` 个失败项，然后立即退出。
2. 会话非空但消息 `count=0`：告知“当前查询范围内未获取到可用于分析的消息数据”；若为 `partial_ready`，同时告知 `read-ready.failures.length` 个失败项，然后立即退出。
3. 总消息数大于 0、但部分会话没有消息组：保留这些会话并在报告中披露数量，禁止 inner join 静默丢弃。
4. `read-ready.terminalStatus=partial_ready`：只分析已成功数据，并明确结果可能不完整。
5. adapter 发现 schema、identity、meta count 或 checksum 不一致：视为数据校验失败，披露并立即退出。

> 注意：分析需要消息正文才能做意向判断和产品提取，因此会话与消息非空门禁都必须通过。

#### 2.3 生成确定性统计 facts

数据准备完成后，必须先生成并读取 `analysis_facts.md`，再进入 Step 3。该文件是总量、国家分布、高频可解释信号、显式产品卡片热度和关键词优先级买家的唯一统计口径；禁止从 compact markdown 表格里重新手算这些字段。

调用脚本时只使用 `read-ready` 返回的 manifest/token 对，不遍历 `readyDir`，不自行拼接或复制 Ready 文件：

```bash
node <chatAnalysisDir>/scripts/store-analysis-facts.js --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --output-dir '<DELIVERY_ROOT_ABS/data/store-analysis 绝对路径>' --format json
```

`<chatAnalysisDir>` 来自 `chat_analysis_runtime_context.chatAnalysisDir`。脚本会再次校验 manifest 精确字节、readyToken、artifact checksum、Ready schema 和 identity，再基于同一外部 Ready dataset 生成确定性统计。Ready 原始文件仍保留在外部 `readyDir`，脚本只把 `analysis_facts.json/.md` 写入 `DELIVERY_ROOT_ABS/data/store-analysis`。

完整性状态不能从 async run 或 status 投影、也不能只从 facts 推断：必须保留 `read-ready` 顶层完整性字段。`provenanceStatus=legacy_missing` 时不得把 facts coverage 写成“本轮下载完整”；`terminalStatus=partial_ready` 或 `partial=true` 时，即使 facts 自身没有计数异常，也必须披露下载可能不完整。

随后读取命令返回的精确 `markdown_file`。

强制要求：

1. `询盘总览` 的总会话数、有消息会话数、无消息会话数和消息数必须引用 `analysis_facts.md -> Scope`。
2. `来源国/地区分布` 必须直接引用 `analysis_facts.md` 中的 `Country Distribution - All Conversations` 或 `Country Distribution - Conversations With Messages`，并在表名前说明口径；不得混用两张表，也不得自行合并 UK/GB/US 等国家代码。
3. 素材索要、问经理、两者同时出现等比例必须引用 `analysis_facts.md -> Message Signals`。若要写“超过 X%”，X 必须等于 facts 中的百分比；不得估算或四舍五入成更夸张的说法。
4. `产品热度` 必须优先引用 `analysis_facts.md -> Product Signals - Explicit Product Cards`。该表只统计消息中显式产品卡片，不代表所有自然语言提到的产品；产品卡片包装只提供产品结构化信息，不参与付款、报价、物流等关键词匹配。补充非产品卡片的语义洞察必须标注为“补充观察”，不能与 Product Signals 的统计排名混写。
5. `重点买家/跟进优先级` 必须优先引用 `analysis_facts.md -> Buyer Priority Signals - Keyword Based`，并把其 `Signals`、`Evidence buyer message` 和 `Recommended action` 作为排序依据。compact 只用于核对或补充证据，不得只读部分 compact 后自行替换 facts 排名。
6. 店铺询盘分析进入 `artifact_report` 时，无论用户是否明确要求“详尽/完整/全量”，都必须把本轮 conversations compact 与 messages compact 分别从第 1 行连续读到 EOF；未完成时不得进入 AI 文案生成阶段，也不得用已读片段冒充完整分析。
7. `content` 和旧 `text` 同时存在时只使用 `content`；只有消息对象不存在 `content` 字段时才兼容旧 `text`。conversation 的 `latestMessage` 时间包络不作为正文。
8. buyer intent 只使用 buyer 普通文本，或从 inquiry card 中宽松识别并提取出的 `The note of the buyer's inquiry`。纯 `[Card] ...` 标签、产品卡片包装和 inquiry card 的 ID / Product ID / Product Name 元数据不参与付款、报价、物流等关键词匹配；没有可识别 buyer note 的 inquiry card 不产生关键词意向信号。
9. 同一会话中的重复消息保持原样，不自行去重；无 offset 时间按 `meta.timeRange.timezone`（当前为 `Asia/Shanghai`）解释。
10. conversations 与 message groups 使用 left join；无消息会话仍进入总会话数和全部会话国家分布。
11. `read-ready` 顶层 `terminalStatus=partial_ready` 或 `partial=true` 时，即使 facts coverage 没有其他异常，也必须披露 Ready 下载不完整。
12. facts 校验失败时停止，不改用 compact 自行补算。

### Step 3：生成固定 HTML artifact_report

本技能的正常成功交付不再由模型直接撰写 Markdown 报告。固定数据、模型分析和展示层必须分离：

1. `analysis_facts.json` 是确定性事实源。
2. 固定 renderer 先把 facts 转换成 `report_data.json` 和 `insight_plan.json`；plan 已经确定每条洞察的结构、对象和引用。
3. 模型完整阅读本轮数据后，只按 plan ID 写简单的 `ai_prose.draft.json` 文案，不自行选择槽位、类型、对象、引用或置信度，也不直接写 canonical `ai_insights.json`。
4. 固定 renderer 把可用文案与 plan 合并，生成 canonical `ai_prose.json`、`ai_insights.json`、自包含 `report.html` 与 `delivery_receipt.json`。单条文案不可用时由 renderer 丢弃或使用确定性降级内容，不让 AI 文案阻断报告交付。
5. SubAgent 最终只返回三行 artifact wrapper；主 Agent 不读取报告正文，只展示经 Hook 校验的 HTML。

#### 3.1 分析前口径核对

开始分析前仍须核对 `analysis_facts.md` 与两份 compact，业务规则保持不变。这里的“核对”包含以下不可跳过的读取门禁：

- 只读取 Step 2.2 两次 `render-compact` stdout 返回的本轮精确 `compact_file`，conversations compact 与 messages compact 都必须从第 1 行按连续、不重叠且不遗漏的区间读到 EOF。
- 文件较长、一次工具输出被截断时，必须继续读取紧接上一段的后续内容，直到两个文件都明确到达 EOF。只生成 compact、只查看文件大小或行数、只搜索关键词、只读开头/结尾或依赖摘要，均不算完成读取。
- 两份 compact 的完整读取必须发生在写入 `ai_prose.draft.json` 之前；第一遍 renderer、`analysis_facts.md`、`report_data.json` 或 `insight_plan.json` 都不能替代这一步。任一 compact 无法完整读取时，停止本轮 artifact_report，披露实际读取失败，不生成 AI 增强报告。
- compact 用于理解完整对话语义、核对消息先后关系、发现补充需求和识别测试噪声；总量、分布、产品热度和优先级仍以 facts 为准。模型只能为 `insight_plan.json` 已给出的 ID 填写文案，不能把 compact 文本直接变成新 ref，也不能自行添加计划外对象。

完成上述读取门禁后，再逐项核对：

1. 业务员覆盖范围以用户明确指定的业务员列表和 Ready Request `scope.accountIds` 为第一事实来源。禁止用消息中实际出现的 `sellerAliId` 反推本轮业务员范围，也禁止把当前账号范围写成全店范围。
2. `total_conversations` 是纳入采集范围的全部会话；`total_conversations_with_messages` 是统计期内有消息的会话；`total_messages` 是实际采集到的消息总数。禁止将有消息会话数表述为总会话数或含义不明确的活跃会话数。
3. 用户指定的账号数与消息中实际出现的账号数不同时，不得缩小报告范围，也不得猜测未出现账号是无消息、查询失败或尚未完成。范围、成功项和失败项只能来自 Request、`read-ready` 与 facts。
4. `read-ready.terminalStatus=partial_ready` 但仍有有效数据时，只分析成功数据。失败数量严格等于 `read-ready.failures.length`，失败原因只取同一回执；不得重试失败项。
5. `analysis_facts.md` 与 compact 看起来不一致时，以 facts 为准。compact 只用于补充具体买家和消息证据，不作为总量、国家分布、产品热度或优先级排序统计源。
6. 当前账号、全店或本次选定账号范围必须由 facts 中的范围数据交给 renderer 展示；AI 文本不得自行重复日期、账号数、会话数或技术 AliID。

#### 3.2 保留的业务分析维度

模型应根据本轮数据特点选择有价值的分析，不要求填满所有槽位，但不得改变以下判断规则：

| 分析维度 | 固定事实或证据 | 模型可以分析的内容 |
|---------|---------------|------------------|
| 询盘总览 | Scope、国家分布、消息信号 | 总体结构、值得关注的市场与承接重点 |
| 客户意向 | buyer 普通文本或 inquiry buyer note、facts 关键词信号 | 需求摘要、意向解释、下一步验证方向 |
| 产品与市场 | 显式产品卡片 facts、完整 compact 的补充语义证据 | 产品关注方向、市场组合与潜在机会 |
| 根因推断 | 本轮 facts 与 evidence | 对异常、停滞或承接问题提出明确标记的待验证假设 |
| 风险提示 | coverage、商家未读、数据缺口 | 经营风险、判断边界和不可推出的结论 |
| 运营建议 | 已引用的事实、证据或洞察 | 跟进优先级、具体动作与验证方法 |

内容覆盖与去重要求：

1. `insight_plan.json` 决定本轮有哪些可填写的洞察 ID。模型逐项理解 plan 已绑定的业务对象和依据，只负责给有价值的项填写 `title`、`text`，以及确需验证的 `validation_plan`。
2. 总体判断应综合当前 facts 和完整 compact 中有依据的多个业务维度，不要只把同一条买家洞察换一种说法；只有一个维度有依据时才聚焦该维度。
3. 客户、市场和产品分析遵循 facts 的固定排序与 plan 给出的对象范围，不能用 compact 重排，也不能把单周期分布写成趋势。
4. coverage 不完整、商家未读积压、明确数据缺口等风险可以说明；根因只能写成待验证判断，并给出具体 `validation_plan`，不能为凑篇幅补造原因。
5. 建议必须分别解决已有问题或机会，避免堆叠“及时回复、持续跟进”等同义建议。没有充分依据的 plan 项可以不写，renderer 会确定性降级。
6. compact 中出现明显的测试、自动化或占位内容时，应在对应 plan 项的文案中标注“疑似测试噪声”、降低经营解读权重并给出复核方向，不得当成真实机会或趋势。
7. 不同 plan ID 的文案不得重复同一事实、结论或建议。模型不通过新增 ID、对象或引用扩大 plan，也不为满足版式制造洞察。

客户分析仍包含买家等级、咨询产品、需求摘要、意向信号、沟通状态和建议行动。意向是分析判断，不是平台标签，且必须有 buyer 普通文本或 inquiry buyer note 证据：

- 买家等级只取 conversation `contactLevel`，为空时由固定数据层显示未知。
- 咨询产品和需求摘要只从 buyer message `content` 或可识别的 inquiry buyer note 提取。
- 沟通状态使用 `hasUnread`、`unreadMessageCount`、`conversationModifyTime` 和实际消息先后关系；禁止仅凭商家未读推断未回复。
- 建议行动必须针对已引用的需求、意向或沟通状态，不得引入本轮数据之外的买家画像。

| 意向等级 | 判断依据 |
|---------|---------|
| **高** | 明确询价或报价诉求、具体数量、样品、付款方式、公司介绍或采购清单 |
| **中** | 产品规格、合作意向、交期或物流问题、持续互动 |
| **低** | 仅打招呼、信息不完整、单条消息无后续或系统自动消息 |

`unreadMessageCount` 表示商家未读，只影响跟进紧急度，不得提高 buyer intent；商家未读不等于商家未回复。纯卡片标签、产品卡片包装及 inquiry card 的 ID、Product ID、Product Name 元数据不作为意向证据。

产品与优先级规则：

1. 产品热度优先使用 `Product Signals - Explicit Product Cards`，并保持“显式产品卡片”口径。它不自动证明买家询价、付款或下单。
2. 显式产品卡片为空时，只有完整读取 compact 后才可做聊天文本补充观察，并且不得给出精确询盘次数。
3. 跟进排序优先使用 `Buyer Priority Signals - Keyword Based`。buyer intent 和商家未读紧急度必须分开解释，不得用未完整读取的 compact 重新排序。
4. 优先级依次考虑意向信号、商家未读、买家等级、最后活跃时间和消息轮次；模型只分析 `insight_plan.json` 已绑定且能从 facts/compact 核对的对象。
5. 趋势只在本轮存在可比较周期数据时分析；不得把单周期国家分布或产品热度写成上升、下降。
6. “未回复”只在消息先后关系明确时使用。模型可以提出待验证根因和运营建议，但不得给出没有确定性依据的效果提升数字。

#### 3.3 创建本轮唯一 runId 与报告目录

每次分析必须生成全新的安全 `runId`，不得复用旧报告的 ID、目录或 receipt。可用以下命令生成：

```bash
node -e "const c=require('node:crypto'); process.stdout.write('store_analysis_'+Date.now()+'_'+c.randomBytes(6).toString('hex'))"
```

记住该命令的精确输出，后续所有 `<runId>` 必须替换为同一个值。固定目录为：

```text
<DELIVERY_ROOT_ABS>/reports/<runId>/
```

`--output-dir` 必须是该目录的绝对路径，且目录 basename 必须严格等于 `--run-id`。禁止扫描 `reports/`、选择“最新目录”或复用旧产物。

#### 3.4 第一遍 facts-only renderer

从 Step 2.3 的脚本 stdout 取得精确绝对 `facts_file`，执行：

```bash
node <chatAnalysisDir>/scripts/store-analysis-report.js --facts '<facts_file 绝对路径>' --output-dir '<DELIVERY_ROOT_ABS>/reports/<runId>' --run-id '<runId>'
```

第一遍仅用于生成确定性数据和文案计划，不能把它的 receipt 交付给用户。随后完整读取：

```text
<DELIVERY_ROOT_ABS>/reports/<runId>/report_data.json
<DELIVERY_ROOT_ABS>/reports/<runId>/insight_plan.json
```

`report_data.json` 提供确定性展示数据；`insight_plan.json` 中的每个 plan ID 已经绑定 `slot`、`kind`、`subject_ref`、事实引用、证据引用和置信度。模型只理解这些绑定关系，不复制、不修改，也不自行连接引用。第一遍 receipt 的 `aiEnhancement.status=not_requested`，即使已经生成 HTML 也绝对不能交付。

#### 3.5 模型只写 ai_prose.draft.json

写文件前必须确认以下五份本轮输入都已完整读取：conversations compact、messages compact、`analysis_facts.md`、`report_data.json` 和 `insight_plan.json`。缺少任一项时不得创建或更新 AI 文案。生成过文件、只搜索关键词或只读摘要不等于完整读取。

模型必须在同一 run 目录写入：

```text
<DELIVERY_ROOT_ABS>/reports/<runId>/ai_prose.draft.json
```

文件结构固定且简单：根对象只有 `schemaVersion` 与 `items`，`items` 以 `insight_plan.json` 中真实存在的 plan ID 为 key。每项只写 `title`、`text`，确需验证的判断可再写 `validation_plan`：

```json
{
  "schemaVersion": "chat-analysis-ai-prose/v1",
  "items": {
    "overall_assessment": {
      "title": "优先改善高意向线索承接",
      "text": "当前有效需求已经出现，经营重点更适合放在报价完整度和持续跟进上。",
      "validation_plan": "复核重点会话中的首次报价内容与后续跟进情况。"
    },
    "buyer_insight_1": {
      "title": "采购条件表达较为明确",
      "text": "该买家主动表达了报价与交付诉求，适合优先确认规格和贸易条件。"
    }
  }
}
```

强制约束：

1. `title`、`text`、`validation_plan` 只能是纯文本，不得包含 HTML、CSS、JavaScript、Markdown 链接、URL 或内部路径。
2. 只能使用 plan 中存在的 ID；不要自行写 `id`、`slot`、`kind`、`subject_ref`、`fact_refs`、`evidence_refs` 或 `confidence`，也不要创建 canonical `ai_prose.json` / `ai_insights.json`。
3. 文案必须是可以直接阅读的完整句子，不写 `{}`、`{{...}}` 或其他等待 renderer 替换的占位符。精确数据与实体由 renderer 根据 plan 引用展示，模型不需要手工拼接。
4. 待验证的根因或推断应提供 `validation_plan`；普通观察和建议无需为满足格式强行添加。
5. 模型仍可综合完整 compact、facts 与 report data 做总体判断、客户意向解释、产品和市场洞察、根因推断、风险提示和运营建议，但不得引入本轮数据无法支持的事实。
6. 没有充分依据的 plan ID 可以省略。不要为了修复单项文案而反复覆盖整份文件；renderer 会逐项校验并对不可用项降级。

#### 3.6 第二遍带 AI renderer 与 receipt 验收

写完并检查 `ai_prose.draft.json` 后，用同一 facts、同一 runId 和同一 output-dir 重跑。唯一正确的 AI 参数是 `--ai-prose`：

```bash
node <chatAnalysisDir>/scripts/store-analysis-report.js --facts '<facts_file 绝对路径>' --ai-prose '<DELIVERY_ROOT_ABS>/reports/<runId>/ai_prose.draft.json' --output-dir '<DELIVERY_ROOT_ABS>/reports/<runId>' --run-id '<runId>'
```

该命令已由本 reference 完整规定。禁止试探 `--help`、`--insights`、`--ai-insights`、`--ai` 或其他参数，也禁止让模型反复整体重写 canonical `ai_insights.json`。renderer 会为每个 plan ID 独立校验文案，忽略未知或无效项，并生成 canonical 产物。

只使用该命令 stdout 返回的精确 `receipt_file` 和 `html_file`。读取 `receipt_file` 并确认：

1. `schemaVersion=chat-analysis-report-delivery/v1`、`profile=store-analysis`、`deliveryMode=artifact_report`。
2. receipt `runId` 与本轮 runId、目录 basename 完全一致。
3. `validation.safeToPresent=true`，且 `aiEnhancement.status` 是 `complete`、`partial` 或 `unavailable`。AI 部分或全部不可用都不阻断确定性 HTML；第一遍 receipt 的 `aiEnhancement.status=not_requested` 绝对不能交付。
4. `artifacts` 中恰有一个 `kind=html`，其绝对 `path` 等于 stdout 的 `html_file`，并位于当前 `reports/<runId>/`。
5. receipt 必须绑定本轮 facts、`report_data.json`、`insight_plan.json`、canonical `ai_prose.json`、canonical `ai_insights.json` 和 HTML；不得绑定其他 run 或旧文件。
6. `bytes`、`sha256`、`createdAt`、coverage、AI enhancement 状态和 warnings 均存在；不得自行改 receipt、HTML、facts、report data、plan、canonical AI 或 hash。Hook 只负责验证并展示 renderer 产物，不增加业务内容门禁。

固定产物为：

```text
<DELIVERY_ROOT_ABS>/reports/<runId>/report_data.json
<DELIVERY_ROOT_ABS>/reports/<runId>/insight_plan.json
<DELIVERY_ROOT_ABS>/reports/<runId>/ai_prose.draft.json
<DELIVERY_ROOT_ABS>/reports/<runId>/ai_prose.json
<DELIVERY_ROOT_ABS>/reports/<runId>/ai_insights.json
<DELIVERY_ROOT_ABS>/reports/<runId>/report.html
<DELIVERY_ROOT_ABS>/reports/<runId>/delivery_receipt.json
```

`aiEnhancement.status=partial` 或 `unavailable` 时仍必须交付 HTML：报告保留确定性数据区块，并披露 AI 文案的实际可用状态。禁止改回 inline 长分析，也禁止把 AI 缺失描述成整份报告失败。

#### 3.7 最终输出协议

receipt 验收通过后，最终 assistant `<task_result>` 必须且只能包含下面三行。路径必须是本轮 receipt 的绝对路径；不得使用 Markdown code fence，不得添加标题、解释、HTML 链接或分析正文：

```text
[CHAT_ANALYSIS_ARTIFACT_REPORT]
runId: <runId>
receipt: <DELIVERY_ROOT_ABS>/reports/<runId>/delivery_receipt.json
```

以下情况不使用 artifact wrapper，保持简短 inline 交付：

- Step 2 的会话或消息非空门禁未通过：按既有 `no_data` 文案说明无可分析数据。
- Ready、facts 或 renderer 自身执行失败，或最终 receipt 为 `failed` / `no_data` / `safeToPresent=false`：只披露本轮实际失败原因，不输出业务分析，不展示旧报告，也不回退到第一遍 HTML。单条或全部 AI 文案不可用不属于这里的交付失败，由 renderer 以 `partial` / `unavailable` 降级并继续交付。

---

## 输出要求

1. **固定 HTML 交付**：正常成功和 partial 结果都由固定 renderer 生成 `report.html`，SubAgent 不直接撰写或修改 HTML。
2. **模型只写简单文案**：模型自由分析仅进入 `ai_prose.draft.json` 的 plan ID 文案；展示结构、精确数字、实体标签、引用说明和 canonical AI 均由 renderer 负责。
3. **不显示 aliId**：用户可见 HTML 中不出现任何技术 ID；AI 文本也不得重复或变形输出 AliID。
4. **用户友好**：AI 文本使用商家可理解的业务语言，把事实、推断、风险和建议表达清楚，不暴露内部协议字段。
5. **严禁编造**：所有事实、证据和分析对象必须来自本轮 facts、compact、`report_data.json` 与 `insight_plan.json`；无数据时不生成填满“暂无数据”的报告。
6. **保留分析空间**：模型可以跨多条本轮事实和消息做综合判断、提出待验证根因和运营建议；程序拥有结构、对象和 refs，模型拥有文案分析空间。
7. **部分结果可见**：`partial_ready` 必须生成可见 HTML，并由固定 coverage 区块披露严格等于本轮回执的失败数量、原因及可能不完整；最终仍只返回三行 wrapper。
8. **隐藏内部数据位置**：用户可见 HTML 不展示 readyToken、manifest、`storeRoot`、`.accio` 路径、Ready 原始文件或 delivery 内部路径。
9. **禁止正文回流**：artifact receipt 验收成功后，最终 `<task_result>` 不得包含报告摘要、数字、买家名、表格、文件链接或任何额外说明。

---

## 与相邻技能的边界

| 需求 | 处理方式 |
|------|---------|
| 用户只查原始聊天记录 | 转交「对话历史获取」（`conversation-history.md` 或 `msg-history.md`） |
| 用户只按字段或预定义消息行为筛选买家 | 转交 `buyer-filter.md` |
| 用户要生成回复话术 / 批量回复 / 发送消息 | 告知本技能仅做“分析与建议”，转交 `seller-reply.md` 生成回复，并仅在商家明确确认后发送消息 |
| 用户要跨年度/跨账号关联分析 | 告知 IM 查询只支持当前下载能力允许的时间窗口，不支持跨账号合并；列出可分析的子账号，由用户选择 |
| 邮件 / WhatsApp / 第三方 IM 聊天记录 | 本技能仅支持国际站 IM/RFQ；建议在对应平台导出后再分析 |
| 自动每日发送跟进表 / 系统级定时报告 / 邮件外发 | 本助手仅支持插件内 skill 在新会话被触发；外部邮件/系统级定时请在卖家中心 → 消息通知配置 |
| 浏览器 UI 自动化（“替我点开聊天界面”“替我下载附件”） | 不属于本技能能力；建议人工进入 [im.alibaba.com](https://im.alibaba.com) 处理 |

**对负反馈的回应**：用户多次反馈“分析没看到”或“还是没结果”时，禁止重复“正在分析”；若已有经校验的部分数据，立即降级输出已采集的部分会话清单、失败项和平台手动入口；若实际会话或消息为 0，只说明无数据后退出。

---

## 已知限制

- **IM 时间窗口**：平台聊天数据只支持当前 DownloadRuntime 允许的时间范围，不支持任意历史窗口；超出范围时先说明并建议缩小范围或手动导出。
- **Ready 部分成功**：`partial_ready` 只包含已成功工作项；失败项不自动重试，也不与其他来源合并。
- **会话/消息不强制 1:1**：部分会话没有消息组是合法输入，分析必须 left join 保留并披露。
- **意向判断非绝对**：高/中/低意向判断基于消息内容的语义分析，存在判断偏差的可能。
