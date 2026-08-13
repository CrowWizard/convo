---
name: 回复建议
description: 为商家生成可直接发送给买家的回复话术和跟进消息，并在商家明确确认后发送。当用户想跟进买家、挽回买家、生成回复方案、发送消息、需要回复建议、批量回复多个买家时使用。适用表达：“帮我跟进这个买家”、“生成回复话术”、“这个买家怎么回”、“帮我回复”、“这种情况怎么回”、“批量生成回复”、“给这些买家都生成回复”、“全部发送”、“发送指定买家”。不用于单纯查询聊天记录或联系人列表，此类使用 conversation-history.md / msg-history.md；不用于只做询盘洞察、客户意向分析、跟进优先级报告且不需要话术的任务，此类使用 store-analysis.md。
---

# 商家智能回复生成与确认发送

## 回复买家范围

**`seller-reply.md` 技能仅支持对“本账号”交流的买家生成回复。如果用户要生成关于非本账号买家的回复，告知用户暂不支持跨账号回复。**

根据买家最后一条消息的时间间隔，自动选择回复策略并按需加载详细方案。默认预览模式支持单个买家生成 3 个方案，也支持多个买家批量生成精简回复并汇总为表格；用户已经明确要求“生成并发送”时进入直接发送模式，每个买家只生成 1 个最优回复并在同一轮发送。

## 中间文件约定

本 skill 只消费买家筛选阶段已经物化的 buyer 快照，不直接读取 `DELIVERY_ROOT_ABS/sessions/{filter_id}/filters/` 下的 convfilter/msgfilter 文件，这是上游筛选产物，不是 seller-reply 的数据源。每个买家的唯一事实输入位于 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/`：

- `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/conversations.compact.md`：首选读取入口，提供轻量会话上下文。
- `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/messages.compact.md`：回复生成首选的消息上下文紧凑视图。
- `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/conversations.json`：必需的权威会话数据源；仅在 compact 缺失、信息不足、需要精确字段或存在多会话歧义时读取。
- `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/messages.json`：必须由 `finalize-filter-buyers --ready-manifest-file ... --ready-token ...` 从经校验的 Ready dataset 物化，且通过非空门禁。


## 与相邻技能的分工

使用本技能：
- 用户要求"跟进买家"且期望产出可发送消息
- 用户要求"怎么回/帮我回复/生成话术/批量回复/挽回买家/发送消息"
- 用户已经有买家名单，希望为这些买家逐个生成跟进话术

不要使用本技能：
- 用户只是要查看聊天记录、最近消息、有商家未读消息的买家、最近沟通过谁、按明确字段筛选联系人：使用 `conversation-history.md / msg-history.md`
- 用户只要求客户意向分析、询盘洞察、重点跟进优先级、需求产品/来源国/产品热度报告，但没有要求生成话术：使用 `store-analysis.md`

本技能可以依赖 `msg-history.md` 获取一份 conversations+messages Ready dataset，再由 `buyer-filter.md` 定位并通过 `finalize-filter-buyers --ready-manifest-file ... --ready-token ...` 物化目标 buyer。conversation-only 是普通筛选的合法物化终态，但其来源 Ready dataset 已固定为 `messages=true`；若既有 buyer 快照缺少消息，必须复用同一来源的 `readyManifestFile + readyToken` 重新定位、物化，禁止因此创建第二个 ARID 或逐 buyer 联网补拉。只有来源 Ready identity 缺失或 `read-ready` 顶层 `request` 的账号/时间范围不匹配时，才按 `msg-history.md` 的标准单次 async 提交与同任务 status 轮询流程准备新 Ready dataset，失败不重提。回复生成轮的最终产物必须是回复话术或跟进消息，商家确认发送轮的最终产物必须是逐项发送结果。

## 第 0 步：识别交付模式与发送确认续跑

### 0.1：交付模式判断

进入聊天数据获取和回复生成前，必须根据用户当前消息确定且固定本轮 `delivery_mode`：

- `preview`：默认模式。只生成回复建议，按后续规则展示方案并等待用户确认发送。
- `direct_send`：用户在当前消息中已经明确、肯定地要求生成回复后执行真实发送。每个获批买家只生成 1 个最优回复，落盘后在同一轮调用 `send-message --scheme-id default --yes`，不再要求用户选择方案或二次确认。

只有同时满足以下条件才可进入 `direct_send`：

1. 当前消息同时包含代拟/生成回复意图和明确的执行发送意图，例如“生成回复并发送给 Summer”“帮我写一条最合适的，直接发给他”“给这些买家分别生成回复并全部发送”“生成后直接发送，不用让我选”。
2. 发送对象是唯一买家，或用户明确指定了完整集合（例如“这些买家”“以上买家”“全部发送”）。多买家请求只明确要求生成、未明确发送全部或具体买家时仍为 `preview`。
3. 当前消息不包含“先看看”“审核后”“确认后再发”“暂不发送”“不要发送”等预览、延迟或否定条件，也不是“可以生成并发送吗”这类能力询问。

“帮我回复”“生成可发送的话术”“给我回复建议”“怎么回复”单独出现时只表示生成可用话术，不能视为真实发送授权，统一进入 `preview`。不得从历史消息中的发送表达推断本轮 `direct_send`；发送授权必须来自用户当前消息。

`direct_send` 只免除生成后的二次确认，不放宽任何身份、数据和发送对象门禁。买家定位不唯一、同一买家存在多个可发送会话且用户未指定、发送范围不明确、`sellerAliId != selfAliId`、缺少必要字段、消息为空或用户要求先编辑时，均不得发送；应说明具体阻断原因并请求必要信息，不得自行选择。

### 0.2：识别上一轮发送确认续跑

如果用户当前消息是对上一轮回复建议的发送确认，例如“全部发送”“发送第 2 个”“发送 Summer”“方案 1”“暂不发送”，不要重新拉取会话或重新生成话术：

1. 发送确认必须优先通过 `sessions_send` 接续上一轮生成回复建议的同一个 SubAgent session。若被重新 `sessions_spawn`，主 Agent 必须在 task 中显式传入 `continuation=true`、明确的 8 位 `filter_id`、用户当前确认指令，以及可核验的上一轮业务产物路径；不得传上一轮 CA 根目录，也不得创建或搜索其他 `ca-*`。
2. `send-message` 自身会在固定的绝对路径 `WORKCTL_CONFIG_DIR/chat-analysis/send-receipts/` 下维护持久化幂等回执，该回执不位于 delivery 中，也不需要 Agent 手工读取或创建。不得删除、改写回执或切换 `WORKCTL_CONFIG_DIR` 来绕过去重，也不得重新拉取会话或消息。
3. 按当前 SubAgent session 上文中上一轮正文展示的编号、买家和方案解析用户选择；如当前 `DELIVERY_ROOT_ABS/direct_answer.md` 存在，可仅作为同一 session 内的辅助校验。随后映射到同一 `DELIVERY_ROOT_ABS/sessions/{filter_id}/` 下的同名目录：
   - 买家目录名固定为 `<contactAliId>_<contactName>` 的安全化结果，`DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/` 与 `DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/` 必须位于同一 filter ID 且目录名完全一致。
   - `DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/` 下只有一个 `reply_<scheme-id>.txt` 时可自动选中；存在多个回复文件时，用户必须明确方案，之后把对应 `<scheme-id>` 传给 `send-message --scheme-id`。
   - “全部发送”只包含回复目录中唯一方案的买家；存在多方案的买家必须先追问方案，不得默认选择。
4. 用户指定买家名称但同名命中多个 `contactAliId` 时必须请用户确认；不得按名称猜测。用户指定序号时必须与上一轮展示正文中的编号一致。
5. “暂不发送”时不调用发送命令。确认发送时直接进入第 5 步，由 `send-message` 从两个买家目录读取并校验所有发送字段和回复原文。
6. 若当前 SubAgent session 上下文、指定 filter ID 的 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/`、`DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/` 或明确方案缺失，停止并说明无法安全确定发送对象；不得扫描 `deliveries/` 或其他 `ca-*`，不得通过 `sessions_history` 或旧 `direct_answer.md` 恢复，不得重建发送参数或重新取数。

## 语种规范

1. **全文输出语种跟随用户 query 的语种**：场景判断、对话分析、策略分析、知识思考等所有描述性文字，均使用用户 query 的语种输出。
2. **回复话术双语展示**：每条回复话术同时展示两个版本：
   - **买家语种原文**（方便用户直接复制粘贴发送给买家）：根据买家使用的语言或买家国家推断其语种
   - **用户 query 语种译文**（方便用户理解内容含义）
3. 如果买家语种与用户 query 语种一致，则无需重复展示译文。

## 知识分析

当获取到买家画像、商家信息、知识库知识、商品详情等有价值的知识后，在**对话分析**阶段新增一个 **「知识分析」** 小节，向用户展示对这些知识的分析和使用决策。内容包括：

- 从买家画像中发现了什么有用信息（品类偏好、活跃度特征、搜索意图等）
- 商家信息中哪些优势可以用于本次回复
- 商品详情中哪些信息能直接回答买家问题或制造话题
- 知识库中哪些信息能直接回答买家问题或制造话题
- 哪些知识本次**未使用**及原因（如与场景不匹配、信息冗余等）

> 注意：知识分析是给用户看的分析过程，不是给买家看的内容。思考中可以提及买家画像数据，但生成的回复话术中**绝不暴露**买家隐私画像信息。

## 知识引用

每条回复话术下方附加一个 **「知识引用」** 标注，简要说明该方案使用了哪些知识来源，格式如：

```
📚 知识引用：买家画像（品类偏好）、商品详情（价格/SKU）、知识库（尺码选择）
```

如果某方案未使用任何外部知识（纯基于对话上下文），标注为：
```
📚 知识引用：基于对话上下文
```

## 第 1 步：获取当前时间

如果当前对话中已有公历和农历时间信息（如之前已执行过 `workctl workflow chat-analysis get-date`），可直接使用，无需重复执行。

否则执行 workflow 获取当前精确时间（含农历）：

```bash
workctl workflow chat-analysis get-date --format json
```
输出包含 `current_time`、`timestamp_ms`、`lunar_date`、`lunar_ganzhi` 等字段。

## 第 2 步：获取聊天记录

回复必须建立在 messages=true 的经校验 Ready dataset 上：

- 已有 Ready dataset 只有在 `read-ready` 顶层 `request.scope`、`request.timeRange` 与本轮完全一致，且 `request.include.messages=true` 时才可复用对应的 `readyManifestFile + readyToken`。
- 没有匹配 Ready dataset 时，读取 `msg-history.md`，最多形成一个 accepted async lifecycle；提交默认 inline，只有该 reference 定义的 marker 才允许同 ARID、同 canonical Request 使用固定文件 fallback 一次。随后只执行同任务 status 轮询和一次 read-ready。
- `read-ready` 顶层 `provenanceStatus`、`terminalStatus`、`partial` 和 `warnings` 必须延续到最终披露；不能用 status 投影或 `read-ready.status` 覆盖。`provenanceStatus=legacy_missing` 时不得声称数据完整；`terminalStatus=partial_ready` 时必须披露。具体失败明细只使用顶层 `failures`，失败数量固定为 `read-ready.failures.length`。
- 下载、同任务 status 查询、校验或 adapter 失败时直接披露并退出；不查询其他任务、不重提、不调用 retry 或底层消息接口。
- Agent 只把工具结果返回的 `--ready-manifest-file` 与同一次 `--ready-token` 交给筛选、渲染和物化命令。真实 Ready 原始数据留在外部 session Ready 目录，不复制到 delivery。

从聊天记录中提取：
- 买家最后一条 **非系统** 消息内容
- 买家最后一条 **非系统** 消息的时间戳
- 正在沟通的商品ID prod_id（产品卡片、产品链接中提取）
- `contactAliId`（买家id，用于后续 workctl 调用）
- `country`（Ready v1 的买家国家；已知时用于显式覆盖商品详情查询的国家代码，缺失时 `get-product` 由 CLI 使用 `US` 默认值）

### 2.1：基于筛选后的买家生成回复

筛选阶段交付给本技能的唯一入口是 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/`。其下每个 `<buyer_name>` 目录即为该轮筛选后的一个买家。对每个 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/`：

1. 先读取 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/conversations.compact.md`，用于确认 buyer、conversation 和账号字段。
2. `messages.json` 和 `messages.compact.md` 必须来自同一次带 `readyManifestFile + readyToken` 的 `finalize-filter-buyers`。任一缺失或实际消息数为零，说明当前 buyer 快照不满足回复条件；不得在 buyer 目录原地联网补拉。
3. 若输入是 conversation-only buyer，复用其来源的同一份 `messages=true` Ready identity，按 `buyer-filter.md` 重新执行相同买家条件并物化 conversation+message buyer；不得逐 buyer 补拉。只有来源 Ready identity 缺失或 `read-ready` 顶层 `request` 的账号/时间范围不匹配时，才按 `msg-history.md` 形成最多一个 accepted async lifecycle、执行同任务 status 轮询和一次 read-ready；除该 reference 的 marker 明确解锁同 ARID、同 canonical Request 的唯一固定文件 fallback 外，任一步失败都直接披露并退出，不自动重提。
4. 只有目标 buyer 的实际消息数大于 0 才进入回复生成。指定范围的总消息数为 0 时直接告知“指定账号和时间范围内没有查询到消息”并退出，不生成空回复。
5. 优先读取 `messages.compact.md`；需要精确时间戳、产品信息或未展示历史时读取同目录已物化的 `messages.json`。conversation JSON 只补足发送和身份字段，不作为消息正文来源。
6. `read-ready.terminalStatus=partial_ready` 时，只为已成功物化且消息非空的 buyer 生成回复，并披露严格等于 `read-ready.failures.length` 的下载失败数量及结果可能不完整；不得补拉失败 buyer。


### 2.2：指定买家回复

和 2.1 的消费路径相同。买家定位及其上游 filter 文件由 `buyer-filter.md` 负责；定位和物化成功后，本技能只消费返回的 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/`，其中只包含用户确认要回复的买家。

指定买家回复必须先定位买家，再生成话术。买家定位逻辑只维护在 `buyer-filter.md` 的"指定买家定位协议"中：

1. **先准备完整 dataset**：按 `msg-history.md` 获得当前账号、所需时间范围的 messages=true `readyManifestFile + readyToken`。seller-reply 只支持本账号。
2. **再执行指定买家定位协议**：按 `buyer-filter.md` 调用带 `--ready-manifest-file` 和 `--ready-token` 的 `filter-conversations`。无命中时直接认为未查到，不搜索其他文件或接口。
3. **定位失败立即停止**：未查到买家，或命中多个买家但用户未确认时，立即退出；不要生成通用回复话术，不要编造买家或会话。
4. **定位成功后一次物化完整 buyer**：执行：

```bash
workctl workflow chat-analysis finalize-filter-buyers --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --conversation-file '<filter-conversations 返回的 output_file 绝对路径>' --filter-id '<filter_id>' --format json
```

只有物化后的消息非空门禁通过后才进入回复生成。不得直接分析 filters 目录，也不得逐 buyer 再次下载。

失败时统一使用以下用户可见表达：
- 未查到：`未在当前账号/当前可查询会话范围内查到该买家，无法回复。`

注意事项（仅适用于已经成功定位买家之后）：

1. **message compact 优先**：conversation compact 用于确认买家和会话字段；回复正文上下文必须来自非空 `messages.compact.md`，不足时才读取同目录 `messages.json`。

2. **禁止 filter 兜底**：buyer 文件缺失、为空或不可读时，不得改读 `DELIVERY_ROOT_ABS/sessions/{filter_id}/filters/`、`DELIVERY_ROOT_ABS/data/` 或工具上下文拼造回复事实；应将该买家列为未生成。输入原本是 conversation-only 时，只允许复用其同一来源 `messages=true` Ready identity 重新定位并物化；来源 Ready identity 缺失或 `read-ready` 顶层 `request` 的账号/时间范围不匹配时，按 `msg-history.md` 的标准单次流程重新准备完整 Ready dataset，失败后直接退出。

3. **JSON 按需读取边界**：message compact 已足够生成回复时不重复读取 message JSON；需要补足精确时间戳、产品信息、未展示的历史消息或解决多会话歧义时读取 `messages.json`。需要精确 ID 或发送字段时读取 `conversations.json`；conversation JSON 不替代 message 正文。

4. **数据提取**：遍历 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/` 下所有有效 `<buyer_name>` 目录，从 conversation compact/JSON 提取 `conversationId`、`contactAliId`、`sellerAliId`、`country` 等会话字段，从 message compact/JSON 提取最后一条非系统买家消息及其时间戳；不得从 conversation 产物推断消息正文。


## 第 3 步：计算时间差并判断场景

从聊天记录中取出买家最后一条非系统消息的时间戳（毫秒），执行 workflow 精确计算。

`calc-silence` 的作用：计算买家最后消息距今的时间差，**以 12 小时为分界线**划分场景——≤12h 判定为 `deal-assist`（促单助攻），>12h 判定为 `activate-marketing`（激活营销）。同时输出 `diff_hours`、`diff_days`、沉寂等级（`silence_level`）和中文标签（`silence_label`）。

**单买家**：
```bash
workctl workflow chat-analysis calc-silence --timestamp-ms <buyer_last_msg_timestamp_ms> --format json --output "DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/silence_result.json"
```

**多买家**：将所有买家的最后消息时间戳汇总为 JSON 对象后，通过 stdin 传入：

**POSIX shell**：

```bash
printf '%s' '{"Summer Zhang":"1758268105291","Mike Johnson":"1758167000000"}' | workctl workflow chat-analysis calc-silence --stdin --format json --output "DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/silence_result.json"
```

**Windows PowerShell**：

```powershell
Write-Output '{"Summer Zhang":"1758268105291","Mike Johnson":"1758167000000"}' | workctl workflow chat-analysis calc-silence --stdin --format json --output "DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/silence_result.json"
```

POSIX shell 使用 `printf` 模板；Windows PowerShell 使用 `Write-Output` 模板。两者传入相同的 JSON Object，不得跨 shell 改写或混用。stdin 内容为 `{ "Summer Zhang": "1758268105291", "Mike Johnson": "1758167000000" }` 这类买家名到毫秒时间戳的 JSON 映射。命令完成后读取 `DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/silence_result.json`；单买家结果和批量结果均位于完整 JSON envelope 的 `data` 中，批量模式下每个买家包含 `scenario`、`silence_level`、`silence_label`。

### 场景路由（关键分支）

根据 workflow 输出和对话场景选择回复方案。只有 buyer 目录已经存在由当前已验证 Ready dataset 物化的非空 message 产物时才能继续生成上下文化回复；否则进入“未生成回复的买家”并披露消息不可用。

#### 两种方案的区别

| 维度 | 促单助攻（deal-assist） | 激活营销（activate-marketing） |
|---|---|---|
| **核心目标** | 解决当前卡点、推进当前交易成交 | 重新激活买家、营销新机会、开启新订单 |
| **适用场景** | 买家有明确在谈需求，对话处于推进中（如询价、确认MOQ、讨论样品/物流） | 买家已沉寂，当前无明确在谈订单，需要重新建联 |
| **时间参考** | workflow 判定 ≤12h | workflow 判定 >12h |
| **策略方向** | 精准回答当前问题、扫除交易障碍、主动前探下一步 | 新品推荐、节日问候、行业趋势、制造新对话契机 |

#### 场景判断规则

**判断优先级：workflow 输出 > 对话内容兜底**

1. **优先采用 workflow 输出**（正常情况）：
   - `calc-silence` 成功执行并输出 `scenario` 字段时，**直接采用** workflow 的判断结果
   - `scenario=deal-assist` → 加载促单助攻方案
   - `scenario=activate-marketing` → 加载激活营销方案

2. **workflow 未返回结构化 `scenario` 时根据对话内容兜底**：
   - 对话仍有明确在谈需求或待解决交易卡点 → `deal-assist`
   - 对话已无明确在谈订单、需要重新建立联系 → `activate-marketing`

根据场景判断结果加载对应方案：
- **deal-assist** → 读取 [deal-assist.md](deal-assist.md)
- **activate-marketing** → 读取 [activate-marketing.md](activate-marketing.md)
- 同时使用 workflow 输出的 `silence_level`（沉寂等级）和 `silence_label`（中文标签）供方案文件使用（缺失时可留空）
- **只加载命中的那一个方案文件**，不要同时读取两个
- 继续第 4 步正常生成回复

**多买家场景**：批量处理时，只有具有非空 message 产物的买家按 workflow 返回的 `scenario` 选择方案；没有有效 message 产物的买家进入“未生成回复的买家”，不得从 conversation 数据推断回复内容。

## 第 4 步：生成回复

### 4.0：确认当前账号并过滤买家

生成任何回复前，先按 `prompt.md` 确保本轮已生成账号身份文件；若本任务尚未生成，执行：

```bash
workctl workflow chat-analysis resolve-id --output-file '<DELIVERY_ROOT_ABS>/resolvedId/account_identity.json' --format json
```

- 后续读取固定 `DELIVERY_ROOT_ABS/resolvedId/account_identity.json`；当前账号只取 `CURRENT_SELF_ALIID`，不得重复执行 resolver 或直接调用 member list。
- 只为 `sellerAliId == CURRENT_SELF_ALIID` 的会话生成和发送回复；非当前账号对接的买家必须进入“未生成回复的买家”列表并注明原因。
- 会话缺少 `sellerAliId`、`conversationId` 或 `contactAliId` 时不得发送，也不得补造字段。

### 按场景生成回复

**单买家**：`delivery_mode=preview` 时按方案文件的模板生成 **3 个不同方向** 的回复方案；`delivery_mode=direct_send` 时只生成 **1 个最优回复**。

**多买家**：默认每个买家生成 **1 个最优回复方案**（而非 3 个），包含策略方向和回复话术。仅 `delivery_mode=preview` 时，第 4.1 节定义的重点买家可在表格前详细展开；`delivery_mode=direct_send` 时禁止生成重点买家多方案，每个获批买家严格只有 1 个回复。

`direct_send` 的最优回复必须直接综合生成，不得先生成 3 个候选再任选其一。选择标准依次为：准确回应最新问题、不编造未知业务信息、不重复已发送内容、缩短下一步成交路径、符合商家最近真实回复风格；必要信息不足时只提出最关键的一个澄清问题。

### 4.1：单买家、重点买家与批量回复

- `delivery_mode=preview` 且用户明确指定一个买家时，输出该买家的详细分析和 3 个不同方向方案，并分别写入 3 个 `DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/reply_<scheme-id>.txt`；用户选定方案前不得调用发送命令。
- `delivery_mode=preview` 的多买家场景中，每个买家至少生成 1 个最优方案。高价值、高意向、需求复杂、付款/订单相关或存在争议风险的买家可作为重点买家，最多 3 个；只有实际为其生成并展示多个方案时，才放在批量表格前详细展示。若重点买家仅生成 1 个最优方案，则不单独展开，必须与其他单方案买家一起进入批量表格。
- `delivery_mode=direct_send` 时，无论单买家还是多买家，每个获批买家都只生成一个 `reply_default.txt`，不生成也不删除既有的 `reply_1.txt` / `reply_2.txt` / `reply_3.txt`，不进入重点买家多方案展示，也不询问用户选择方案。若同目录已有 `reply_default.txt`，必须用本轮新生成的买家语种回复原文覆盖，禁止复用旧内容。
- 已经在表格前展示多方案详细回复的重点买家，不得再次进入批量宽表；同一买家在一次结果中只能归入“重点买家详细回复”或“批量表格回复”其中一类。优先使用 `contactAliId`、其次使用 `conversationId` 判断是否为同一买家，只有缺少稳定 ID 时才使用 `contactName`。
- 未进行多方案详细展示的其余已生成回复买家统一进入批量宽表，每人 1 个最优方案。不得因为排除已详细展示的重点买家而遗漏其他买家。
- 最终必须同时说明圈选总数、重点买家多方案详细回复数、批量表格回复数和未生成数，并满足：`重点买家多方案详细回复数 + 批量表格回复数 + 未生成回复买家数 = 圈选买家总数`。重点买家只有 1 个方案时计入批量表格回复数，不计入重点买家多方案详细回复数。
- 被当前账号过滤或缺少必要字段的买家只进入“未生成回复的买家”，不生成话术、不进入可发送范围。

## 回复跳转链接规则

每条回复话术都需要附带一个 **「复制并打开聊天」** 跳转链接，点击后可跳转到聊天页面并将话术自动填入输入框。

### chatLink 获取规则

仅对已通过当前账号过滤的买家，调用动态工具获取 `chatLink`：

```bash
workctl icbu tm get-communication-chat-token --target-ali-id <contactAliId> --format json
```

该命令的 `scene` 固定由 CLI 默认传入 `chat`，这里不要显式设置 `--scene`。

仅当返回 `success=true` 且存在 `chatLink` 时，使用返回的 `chatLink`。若 `contactAliId` 缺失、工具失败、`success=false` 或未返回 `chatLink`，跳转链接留空并提供手动入口，**禁止编造 URL**。真正发送时由 `send-message` Go workflow 重新获取 `chatToken`，禁止把 `chatToken` 写入任何文件。

### replyContent 拼接规则

在 chatLink 基础 URL 后拼接 `&replyContent=<URL编码后的回复话术>`，构成完整跳转链接。

拼接方式：
- 取回复话术的 **买家语种原文**（即用户可直接发送给买家的内容）
- 对话术内容进行 **URL 编码**（百分号编码，空格编为 `%20`，特殊字符如 `!` `?` `😊` 等均需编码）
- 拼接到 chatLink 后：`chatLink&replyContent=<编码后的话术>`

示例：
- chatLink: `https://onetalk.alibaba.com/message/weblitePWA.htm?activeAccountId=123&activeAccountIdEncrypt=xxx`
- 话术原文: `Hi! How are you?`
- 完整链接: `https://onetalk.alibaba.com/message/weblitePWA.htm?activeAccountId=123&activeAccountIdEncrypt=xxx&replyContent=Hi%21%20How%20are%20you%3F`

输出格式：`[复制并打开聊天](完整链接)`

## 回复结果统一输出规范

本节是回复结果展示的唯一入口，统一规定单买家和多买家场景下的模板选择与最终展示方式。`deal-assist.md`、`activate-marketing.md` 和 `batch-reply-template.md` 只提供本节指定场景的具体版式；先按本节完成路由，再生成用户可见结果，不要自行发明其他版式。若其他章节的输出描述与本节冲突，以本节为准。

### 通用展示规则

- **先判断买家数量，再判断场景**：仅有 1 个买家时使用单买家详细展示；有 2 个及以上买家时使用多买家展示。
- **分析文字跟随用户 query 语种，话术按买家语种展示**；买家语种与用户 query 语种不同时紧随其后展示译文，相同时省略译文。
- `delivery_mode=preview` 的每个方案必须完整展示策略方向、策略分析、买家语种回复原文、按需展示的译文、知识引用和「复制并打开聊天」入口，不得截断话术或 `replyContent`。
- `delivery_mode=preview` 的跳转入口严格遵循上方「回复跳转链接规则」。没有有效 `chatLink` 时不得编造链接，改为展示规定的手动入口提示。
- 被当前账号过滤、缺少必要字段或接口失败的买家不生成话术，统一放入「未生成回复的买家」。
- `delivery_mode=preview` 时，一轮结果只在全部回复建议和未生成列表展示完成后询问一次是否发送，不要在每个方案或每张表后重复询问。`delivery_mode=direct_send` 时不展示发送确认问题，完成发送后直接展示逐项发送结果。
- `delivery_mode=preview` 的回复建议是需要用户当场选择和确认的交互正文。单买家 3 个方案、重点买家详细方案、批量回复表格、未生成列表及最终发送确认必须全部、完整出现在最终 assistant 消息 / `<task_result>` 中；`delivery_mode=direct_send` 则必须完整返回实际发送话术和逐项发送结果。两种模式都不得因内容较长而裁剪、摘要化或只写“详见文件”。SubAgent 不主动写入 `DELIVERY_ROOT_ABS/direct_answer.md`；宿主 Hook 是本轮该文件的唯一写入者，负责将最终 assistant 消息 / `<task_result>` 原子写入并校验。主 Agent 必须优先读取并原文返回本轮已校验的 `DELIVERY_ROOT_ABS/direct_answer.md`，仅在本轮写入、校验或读取失败时原样回退到同一次调用的最终 assistant 消息 / `<task_result>`。

### 单买家展示

- `delivery_mode=preview` 且 `scenario=deal-assist`：必须读取 [deal-assist.md](deal-assist.md)，严格使用其中的「预览模式输出模板」展示场景判断、对话分析、Todo List 和 3 个回复方案。
- `delivery_mode=preview` 且 `scenario=activate-marketing`：必须读取 [activate-marketing.md](activate-marketing.md)，严格使用其中的「预览模式输出模板」展示场景判断、对话分析和 3 个回复方案。
- `delivery_mode=direct_send`：读取命中的同一方案文件并按其中的「直接发送模式」只生成一个最优回复；真实发送完成后按下方“直接发送结果”输出，不再展示 3 方案模板或发送确认问题。
- 只读取并使用命中的一个方案模板，不要混用两个模板的字段或标题。

### 多买家展示

`delivery_mode=preview` 的多买家场景必须完整读取并严格使用 [batch-reply-template.md](batch-reply-template.md) 的 HTML 宽表模板。不要把普通 Markdown 管道表当作替代品，也不要用 Markdown 管道表复刻相同字段。`delivery_mode=direct_send` 不使用该预览模板，所有买家均生成单方案并在发送后按“直接发送结果”汇总。

以下编号规则仅适用于 `delivery_mode=preview`：

1. 先展示最多 3 个已生成多方案回复的重点买家，并使用其命中的 `deal-assist.md` 或 `activate-marketing.md` 预览模式输出模板。无法可靠判断重点或重点买家只有 1 个方案时，不单独详细展示。
2. 再用 `batch-reply-template.md` 汇总其余所有已生成回复的买家，每个买家只展示 1 个最优方案。已在上方展示多方案详细回复的重点买家必须从批量表格数据集中排除，不得在表格中重复出现。
3. 「回复策略」写明 `促单助攻` 或 `激活营销`，并附简要策略分析。
4. 表格前必须展示圈选总数、重点买家多方案详细回复数、批量表格回复数和未生成数，并校验两个集合互斥且计数成立：`重点买家多方案详细回复集合 ∩ 批量表格回复集合 = ∅`；`重点买家多方案详细回复数 + 批量表格回复数 + 未生成回复买家数 = 圈选买家总数`。重点买家只有 1 个方案时必须计入批量表格回复数。
5. 若有未生成项，紧跟批量回复表格展示「未生成回复的买家」列表；最后再统一展示发送确认提示。

### 回复文件落盘规范

在 `preview` 模式询问是否发送前，或在 `direct_send` 模式执行真实发送前，把每个买家的买家语种回复原文写入标准话术文件。

写入位置：

- 买家资料目录：`DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/`
- 话术目录：`DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/`
- 话术文件：`DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/reply_<scheme-id>.txt`

其中 `<buyer_name>` 必须直接复用 `finalize-filter-buyers` 生成的 `<contactAliId>_<contactName>` 安全目录名；`DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/` 与 `DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/` 的目录名必须完全一致。不要根据展示名称另建目录。回复使用的 buyer 必须由 messages=true Ready dataset 物化并通过消息非空门禁；优先读取 `messages.compact.md`，不足时再读取 `messages.json`。不得从 conversation compact/JSON 生成或推断买家消息内容。

- `DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/reply_<scheme-id>.txt` 只能包含买家语种回复原文，不得包含译文、知识引用、HTML 标签或 Markdown 引用。
- `delivery_mode=preview` 的单买家多方案或重点买家多方案时，每个方案写一个不同的文件，例如 `DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/reply_1.txt`、`DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/reply_2.txt`、`DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/reply_3.txt`。
- 批量单方案以及所有 `delivery_mode=direct_send` 场景，每个买家只写一个 `DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/reply_default.txt`。`direct_send` 复用既有回复目录时必须覆盖该文件并确认本轮写入成功且内容非空；写入或非空校验失败时停止发送，不得读取旧 `reply_default.txt` 兜底。
- 回复目录和文件不得包含 `chatToken`、登录 token 或其他凭证。
- 用户可见回复方案的编号、买家和方案必须与 `<buyer_name>` 和 `<scheme-id>` 保持稳定映射，供下一轮确认发送时直接复用目录。

如果买家目录或回复文件写入失败，不得声称后续可以“一键发送”；仍可展示回复方案和「复制并打开聊天」入口，并明确说明需要手动发送。

## 第 5 步：发送确认与信息发送

仅当同一 filter ID 的规范 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/`、`DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/` 和可发送 `conversationId` 均齐全时才允许真实发送。

`delivery_mode=preview` 时，在展示回复方案后追加一次发送确认：

- 单买家只有 1 条推荐话术：`是否需要我直接发送这条回复？你可以回复：确认发送 / 暂不发送。`
- 单买家有多个方案：`你想发送哪个方案？请回复：方案 1 / 方案 2 / 方案 3 / 暂不发送。`
- 多买家：`是否需要我直接发送以上回复？你可以回复：全部发送 / 发送第 1 个买家 / 发送指定买家或方案 / 暂不发送。`

`delivery_mode=direct_send` 时，用户当前消息已经构成明确发送确认。每个获批买家的 `reply_default.txt` 覆盖写入并通过非空校验后，固定执行 `send-message --scheme-id default --yes`，不得再输出“是否发送”或要求选择方案。即使回复目录当前只有一个文件，也不得省略 `--scheme-id default`；这样复用包含既有 `reply_1.txt` / `reply_2.txt` / `reply_3.txt` 的预览回复目录时仍会精确选择本轮 `reply_default.txt`。初始授权只适用于当前消息明确圈定的买家集合，不得扩大到未指定、定位不唯一或随后发现的其他买家。

```bash
workctl workflow chat-analysis send-message --buyer-dir 'DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>' --reply-dir 'DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>' --scheme-id default --yes --format json
```

发送前必须基于第 0 步和当前 SubAgent session 上下文确认发送对象、买家目录和方案明确：

- 单买家只有 1 条推荐话术：取得用户对该话术的明确发送确认。
- 单买家有多个方案：取得用户对具体方案的明确选择；未选择前不得发送。
- 多买家：取得“全部发送”或指定买家的明确选择；若某买家有多个方案，必须同时明确该买家的具体方案。
- 用户要求编辑话术时，不执行发送命令；引导用户通过「复制并打开聊天」进入聊天页编辑后手动发送。
- `delivery_mode=preview` 的确认续跑中，发送前再次展示即将发送的买家、方案、买家语种回复原文和总条数。`delivery_mode=direct_send` 不要求生成后的二次预览；用户当前消息的明确发送意图在发送对象唯一或集合明确时即为本次确认。接续时始终使用当前 SubAgent session 的 `DELIVERY_ROOT_ABS`，不传递或搜索其他交付目录。

确认发送后，对每个获批买家逐条执行。`delivery_mode=preview` 的单方案买家可省略 `--scheme-id`，多方案买家必须传入用户选定的方案；`delivery_mode=direct_send` 始终按上方命令传 `--scheme-id default`：

```bash
workctl workflow chat-analysis send-message --buyer-dir 'DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>' --reply-dir 'DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>' --scheme-id '<scheme-id>' --yes --format json
```

- `send-message` 必须从 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/conversations.json` 读取 `conversationId`、`contactAliId` 和 `sellerAliId`，从 `DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/reply_<scheme-id>.txt` 读取买家语种原文；Agent 不再显式传这些字段，也不得从聊天上下文重建或猜测。
- `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/` 与 `DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/` 必须位于同一个 filter ID，且 `<buyer_name>` 完全一致。命令会在真实发送前实时核对当前账号；`sellerAliId != CURRENT_SELF_ALIID` 时拒绝发送。
- `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/conversations.json` 中存在多个可发送会话时，命令拒绝猜测；只有用户已明确目标会话时才可额外传 `--conversation-id` 选择该文件中已有的会话。
- `DELIVERY_ROOT_ABS/sessions/{filter_id}/seller_reply/<buyer_name>/` 中有多个 `reply_*.txt` 时必须传 `--scheme-id`；只有一个回复文件时命令自动选择。
- `send-message` Go workflow 内部使用 `contactAliId` 调用 `icbu.tm.get-communication-chat-token` 动态获取 `chatToken`，然后按固定协议调用 `icbu.tm.send-msg`：`domainEnum=ICBU`、`chatTypeEnum=SINGLE`、`messageType=CUSTOMER_TEXT`、`clearRedPoint=true`、`autoReply=true`、`requestFrom=acciowork_reception_seller_reply`。
- 用户确认前只允许使用同样目录参数的 `send-message --dry-run --format json` 做参数预检；dry-run 不获取 `chatToken`、不发送消息，且不得携带 `--yes`。
- 每项执行后立即记录本轮返回的 `success`、`status`、`deduplicated`、`idempotencyKey`、`receiptFile`、`messageID`、`businessID` 或失败原因。Agent 不另写发送状态文件；持久化回执只由 CLI 原子维护。
- 用户重复确认或批量中断后继续时，只能使用完全相同的 buyer/reply 目录、方案和固定的绝对路径 `WORKCTL_CONFIG_DIR` 再调用一次：已发送项由 CLI 直接返回 `deduplicated=true` 的原回执，不再次发信；`attempting` / `outcome_unknown` 项会以 `send_outcome_unknown` 硬阻断，必须先在 OneTalk 核实，不得删除回执或改参数重放。
- 明确业务拒绝（`send_rejected`）代表本次未发送。只有用户查看失败原因、修复问题并再次明确确认后，才可按原命令重试；其他失败不自动重试。
- 全部处理完成后，向用户汇总每个获批项的买家、`conversationId`、方案、`success`、`messageID` / `businessID` 或失败原因，并另外列出未选择和跳过项；不得因部分失败隐瞒已成功发送的结果。

### 直接发送结果

`delivery_mode=direct_send` 的最终正文必须直接展示：发送总数、成功数、失败数、跳过数，以及每个获批买家的买家名称、实际发送的买家语种回复原文、`conversationId`、`success`、`messageID` / `businessID` 或失败原因。成功后不得再询问是否发送；失败项不得自动重试，已生成的回复仍需展示，方便用户核对和手动处理。多买家允许部分成功，必须逐项如实汇总。


## workctl 工具参考

> 所有外部数据工具通过 `workctl ... --format json` 调用；聊天分析相关本地处理统一使用 `workctl workflow chat-analysis ...`。

#### `workctl icbu tm get-buyer-basic` — 买家基本信息查询
- **作用**：① 查询买家基本信息（层级、国家代码） ② 查询买家画像（历史浏览品数据、query数据）
- **数据字段与来源**：
  - `contactAliId`: long，买家id（必需，从聊天记录/会话列表获取）；CLI flag 为 `--contact-ali-id`
  - `prod_id`: string，当前沟通的商品id（可选）；CLI flag 为 `--prod-id`
- **调用示例**：
  ```bash
  workctl icbu tm get-buyer-basic --contact-ali-id <contact_ali_id_value> --prod-id <prod_id_value> --format json
  ```
- **出参**：
  - `buyer_persona`: string，买家画像
  - `buyer_level`: string，国际站买家层级
  - `buyer_country_code`: string，买家国家代码

#### `workctl icbu tm get-seller-basic` — 商家基本信息查询
- **作用**：① 查询商家基本知识 ② 查询商家最近发送的30条消息 ③ 查询商家主营类目
- **入参**：（无必需入参）
- **调用示例**：
  ```bash
  workctl icbu tm get-seller-basic --format json
  ```
- **出参**：
  - `seller_basic_information`: string，商家基本信息
  - `seller_most_recent_messages`: string，商家最近发送消息
  - `seller_main_business_categories`: string，商家主营类目

#### `workctl icbu tm list-seller-knowledge` — 商家知识库查询
- **作用**：查询商家知识库信息，根据买家query检索匹配的知识库内容
- **数据字段与来源**：
  - `query`: string，买家query/买家的问题或需求（必需）；CLI flag 为 `--query`
  - `prod_id`: string，当前沟通的商品id（可选）；CLI flag 为 `--prod-id`
- **调用示例**：
  ```bash
  workctl icbu tm list-seller-knowledge --query "<buyer_message_text>" --prod-id <prod_id_value> --format json
  ```
- **出参**：
  - `knowledge`: string，与query匹配的商家知识库知识

#### `workctl icbu tm get-product` — 商品详情查询
- **作用**：查询商品商详知识（商品属性，SKU，价格，样品，定制等信息）
- **数据字段与来源**：
  - `buyer_country_code`: string，买家国家代码（可选）；已知时可从 `get-buyer-basic` 获取并通过 `--buyer-country-code` 显式覆盖，缺失或为空时省略该 flag，由 CLI 使用内置 `US` 默认值
  - `prod_id`: string，当前沟通的商品id（必需，从聊天记录中提取）；CLI flag 为 `--prod-id`
- **调用示例**：
  ```bash
  workctl icbu tm get-product --prod-id <prod_id_value> --format json
  workctl icbu tm get-product --buyer-country-code <buyer_country_code_value> --prod-id <prod_id_value> --format json
  ```
  第一条用于国家代码未知的情况，CLI 自动使用 `US`；第二条仅在已知买家国家代码时用于显式覆盖。
- **出参**：
  - `prod_info`: string，商品知识

## 工具使用与文件完整性规范

为了确保执行稳定性，必须遵循以下规则：

1. **buyer 快照唯一来源**：完成定位和 messages=true 物化后，只使用其明确返回的 `filter_id`。`messages.json` 缺失或未通过非空门禁时不得原地下载；conversation-only 输入必须复用同一来源 `messages=true` Ready identity 重新定位和物化。只有来源 Ready identity 缺失或 `read-ready` 顶层 `request` 的账号/时间范围不匹配时，才按标准单次流程准备新 Ready dataset，且不自动重试。回复输入始终来自 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/`，不得直接使用 filters 内容绕过 buyer 快照。
2. **JSON 门禁、compact-first 读取**：先确认并读取 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/conversations.compact.md`，再确认同目录 `messages.json` 已通过非空门禁。读取消息时优先使用 `messages.compact.md`，只有 compact 缺失或不足时才读取 `messages.json`；不得用孤立 compact 绕过 JSON 门禁，严禁猜测其他目录或文件名。
3. **避免 Shell 管道依赖**：处理 buyer compact 或 JSON 时使用结构化读取能力，不使用 `cat file | grep ... | awk ...` 等脆弱管道自行筛选或拼接事实。

## 完成度校验

`delivery_mode=preview` 输出批量回复表格前，或 `delivery_mode=direct_send` 执行批量发送前，必须将待处理买家列表与 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/` 下的有效 buyer 目录做比对。每个目录优先使用 conversation compact 中的 `contactAliId` 去重；compact 未提供时再读取 `DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/<buyer_name>/conversations.json`：

- 如果 buyer 目录中的买家未出现在表格中，需补充处理或在表格末尾明确说明跳过原因（如 conversation 为空、必要字段缺失、接口异常等）。
- 必须满足：`重点买家多方案详细回复数 + 批量表格回复数 + 未生成回复买家数 = DELIVERY_ROOT_ABS/sessions/{filter_id}/buyers/ 下按 contactAliId 去重的有效买家数`。

## 错误处理与降级交付

当工具调用失败、数据获取受限或权限不足时，**禁止只说"无法完成"**，必须按以下降级路径提供可用产物：

- **聊天数据硬门禁：** `resolve-id`、`account_identity.json` 读取/校验、async `run`、`status`、`read-ready`、任何 Ready consumer/adapter、账号/身份校验或会话/消息非空门禁任一步失败时，必须披露本次失败并立即退出；唯一例外是 inline run 收到 `msg-history.md` 定义的 fallback marker 时，按该 reference 用同一 ARID、同一 canonical Request 执行一次固定文件 fallback。除此之外不得自动重提、换 ARID、改范围、转用旧接口或生成通用回复模板。实际会话数或消息数为 0 时同样只告知无数据后退出。
- **其他工具失败（单点）：** 仅与聊天数据准备无关的幂等只读辅助工具可自动重试一次；`send-message` 虽有持久化幂等回执保护，仍属于写操作，不因超时或网络错误自动重试。用户再次确认或要求继续批次时才可原样调用，由 CLI 返回已发送回执或阻断结果不确定项。仍失败时：
  - **权限限制处理**：若错误提示为 `Operation requires user approval` 或权限不足，**停止自动重试**。告知用户该操作需要其在界面点击“允许”授权，或因权限不足无法继续。
  - **非权限错误**：告知用户具体错误（接口名 + 错误信息）。
  - 只有既有非空 message 产物可证明买家最后一条消息时，才可继续生成买家上下文化回复；否则告知消息数据不可用并退出，不生成任何回复模板。
  - 通用模板不写入可发送的 `reply_*.txt`，不进入发送范围；对应买家仍计入“未生成上下文化回复”。
  - 提供手动跟进入口：`https://onetalk.alibaba.com/message/weblitePWA.htm`，引导用户在聊天页面查看完整对话上下文。

- **批量部分失败（多买家场景）：** 严禁因部分买家失败而整体放弃。
  - `delivery_mode=preview` 时以表格输出已成功生成回复的买家；`delivery_mode=direct_send` 时按“直接发送结果”逐项输出。失败买家追加“未生成/未发送”列表，每条注明失败原因（如 contactAliId 无效、聊天记录为空、时间范围超限、接口异常）。
  - 表格上方明确标注"成功 X 个 / 失败 Y 个"，禁止隐藏失败项。

- **全量不可用（无买家列表 + 所有 workctl 调用均失败）：**
  - 不要静默失败。明确说明会话/消息采集失败原因和当前查询范围，并告知“当前没有可用于生成回复的数据”。
  - 立即退出本 SubAgent，不生成通用话术，不扩大范围、换参数或重试；可以提供聊天后台 `https://onetalk.alibaba.com/` 供用户手动查看。

- **能力边界前置告知：** 涉及跨子账号聚合、第三方平台数据（非阿里国际站）、付费插件能力或超过当前下载能力支持的原始 IM 范围时，在执行前告知用户当前 skill 的处理范围，并征询是否继续按现有范围生成回复，**禁止承诺无法实现的能力**。不得调用其他接口扩大下载范围。

- **chatLink 缺失：** 跳转链接留空时，必须在话术下方追加文本兜底："请手动打开 `https://onetalk.alibaba.com/message/weblitePWA.htm` 与该买家对话后粘贴上述话术"，禁止编造 URL。
