---
name: 客服接待周报
description: |
  阿里国际站商家客服接待周报生成，汇总店铺诊断、业务员绩效、质检数据，生成包含整体接待数据、业务员接待数据、业务员质检分析三大模块的完整周报。
  当用户询问"生成上周周报"、"客服绩效周报"、"沟通数据周报"、"生成周度诊断报告"等时触发使用。
workflow: |
  1. 账号权限检查（读取 resolve-id 生成文件中的 CURRENT_ADMIN）
  2. 确定 end-date（报告周期自动取截至该日的连续 7 天）
  3. 诊断数据采集（调用 workctl workflow chat-analysis collect-diag-data）
  4. 数据汇总与分析（直接读取 workflow 输出的预计算 JSON，禁止自行汇总原始数据）
  5. 生成周报
enabled: true
---

# 阿里国际站客服接待周报生成器

本Skill帮助阿里国际站B端商家自动生成客服接待周报，汇总店铺诊断数据、业务员绩效指标和质检结果，提供运营洞察和改进建议。

## ⚠️ 数据真实性铁律

> **严禁虚构、估算、捏造任何数据。报告中的每一个数字都必须来自 workctl workflow 的真实返回值。**

- **诊断数据**（回复率、回复时长、深度沟通率、质检记录等）：必须来自 `workctl workflow chat-analysis collect-diag-data` 的真实预计算结果，不得改用其他诊断命令，不得用任何占位符、估算值或历史印象填充。
- **行业对比数据**（行业优秀值、行业平均值）：必须直接使用 workflow 返回的字段值，不得自行估算或套用固定值。
- **若某项指标数据缺失或报错**：对应字段填写「暂无数据」，绝不用猜测值代替。例外：完整 workflow 中 `qualityCheck.table_2_2` 为空表示质检问题为 0 条，不是数据缺失。

---

## 功能概览

本Skill生成的周报包含三大模块：

- **整体接待数据**：分别展示全量买家和 L1+ 买家的店铺核心指标与行业对比，评估整体运营表现
- **业务员接待分析**：分别展示全量买家和 L1+ 买家范围下各客服的回复率、回复时长、新买家数等绩效指标
- **业务员质检分析**：接待质检问题分布与改进方向

## 触发指令

当用户说出以下类型的话时，自动激活本Skill：

- "生成上周周报"
- "帮我生成客服周报"
- "我要一份沟通数据周报"
- "生成周度诊断报告"
- "查看上周客服绩效"
- "帮我分析最近一周各个业务的回复沟通质量和深度"
- "帮我做一下店铺接待诊断"
- "分析阿里国际站最近一周接待数据"

## workctl 工具速查表

账号权限预检和诊断数据采集统一使用 chat-analysis workflow；Agent 不直接解析成员列表，也不直接调用底层诊断接口。

| workflow 命令 | 用途 | 入参 |
|----------|------|------|
| `workctl workflow chat-analysis resolve-id` | 生成当前账号、管理员标记和下挂账号身份文件 | `--output-file '<DELIVERY_ROOT_ABS>/resolvedId/account_identity.json' --format json` |
| `workctl workflow chat-analysis collect-diag-data` | 店铺、账号、质检诊断数据采集与预计算 | `--end-date YYYY-MM-DD --output-dir data --format json` |

`collect-diag-data` 参数限制：

| 参数 | 要求 |
|------|------|
| `--end-date` | 唯一日期参数，必填，格式 `YYYY-MM-DD`；查询周期固定为 `end-date` 向前第 6 天至 `end-date`，首尾均包含，共 7 个北京时间自然日 |
| T+2 限制 | 诊断数据为离线数据，`--end-date` 必须 `<= 当前北京时间日期 - 2 天` |
| `--output-dir` | 固定使用本次交付目录下的 `data`，通常传 `data` |
| `--format` | 固定传 `json` |
| 其他参数 | 不传 aliId、账号 ID 或其他诊断参数 |

> **公开工具边界**：账号权限预检只在本任务尚未生成身份文件时调用一次 `resolve-id`，随后读取固定 `account_identity.json` 的 `CURRENT_ADMIN`；诊断数据采集只调用 `collect-diag-data`。Agent 不直接调用或解析 `workctl icbu member list`，也不拆解、枚举或重建底层诊断调用。权限预检得到的 AliID 不作为诊断参数传入。

## 核心工作流程

### Step 1. 账号权限检查

按 `prompt.md` 确保本轮已生成账号身份文件；若本任务尚未生成，执行以下只读 workflow：

```bash
workctl workflow chat-analysis resolve-id --output-file '<DELIVERY_ROOT_ABS>/resolvedId/account_identity.json' --format json
```

读取命令返回的精确 `identityFile`，其路径必须是本轮 `DELIVERY_ROOT_ABS/resolvedId/account_identity.json`，并按共享账号合同校验 `identitySha256` 和文件字段。权限判断只读取文件中的 `CURRENT_ADMIN`：

- `CURRENT_ADMIN == true`：当前登录账号就是管理员，具备周报权限，继续执行 Step 2。
- `CURRENT_ADMIN == false`：当前登录账号不是管理员，不支持生成周报。向用户返回提示后结束：
  > 当前登录的是子账号，服务周报需要主账号权限才能生成。请切换到主账号后重试，或联系主账号管理员获取周报数据。
- `resolve-id` 查询失败，或 `account_identity.json` 缺失、hash/字段校验失败：无法安全确认当前账号权限，停止流程，不调用 `collect-diag-data`，也不读取原始成员列表自行判断。按共享错误规则处理可重试的只读错误；仍失败时告知用户“账号权限检查失败，无法确认当前账号是否为管理员”，建议稍后重试。

禁止因为 `otherMembers` 中存在 `admin=true` 成员就认定当前登录账号是管理员；权限只取顶层 `CURRENT_ADMIN`。`CURRENT_SELF_ALIID` 不传给诊断接口，也不在用户可见周报中展示。

### Step 2. 确定 `end-date`

`collect-diag-data` 只接收一个日期口径：`end-date`。报告周期始终由 CLI 自动推导为 `end-date` 向前第 6 天至 `end-date`，首尾均包含，共 7 个北京时间自然日。Agent 不计算或传入其他日期参数。

在计算前必须保留两组日期，直到最终报告完成：

- **用户请求周期**：用户原话对应的起止日期。不得被后续 T+2 调整覆盖。
- **实际诊断数据周期**：最终传给 workflow 的 `end-date` 向前 6 天至该 `end-date`，并以 workflow 输出的 `meta.startDate / meta.endDate` 复核。

**`end-date` 选择规则**：

- 用户明确给出截止日期：将该日期作为候选 `end-date`。
- 用户说“上周”：取最近一个满足 T+2 的完整自然周周日作为 `end-date`，报告周期即该周周一至周日。
- 用户说“近 7 天”“最近一周”或未指定日期：取当前北京时间日期减 2 天作为 `end-date`。
- 用户说“今天”“昨天”或其他单个日期：含义是“以该日期为截止日的周报”，不是单日周报；报告仍固定覆盖截至该日的连续 7 天。

**T+2 校验**：最终 `end-date` 必须不晚于当前北京时间日期减 2 天。候选日期过新时，将 `end-date` 调整为最近可用日期。

**T+2 告知是强制交付内容，不是可省略的过程说明**：只要实际诊断周期与用户请求周期不同，必须执行以下两次告知：

1. 调用 workflow 前先告诉用户：原请求周期、诊断数据最大可用日期、调整后的实际诊断周期，以及“诊断数据按北京时间 T+2 产出”的原因；告知后可继续采集，无需为这个确定性调整额外等待确认。
2. 最终周报正文顶部再次同时展示“用户请求周期”和“实际诊断数据周期”，紧跟一行醒目的 T+2 差异说明。禁止只显示实际周期，也禁止把实际周期写成用户请求周期。

若用户请求中还包含可按原周期获取的实时/原始 IM 数据，该部分仍使用用户请求周期；只有诊断指标模块使用调整后的实际诊断周期，各模块标题或说明必须分别标明周期，不得混算。

最大可查 `end-date` 始终为当前北京时间日期减 2 天，实际诊断开始日期始终为最终 `end-date` 向前 6 天。

发生周期差异时，报告顶部必须使用本轮计算出的真实变量填充以下结构，禁止复制固定日期：

> 用户请求周期：`<requested_start>` 至 `<requested_end>`
>
> 实际诊断数据周期：`<actual_start>` 至 `<actual_end>`
>
> ⚠️ 诊断数据按北京时间 T+2 产出，用户请求周期中晚于 `<actual_end>` 的数据尚未就绪，因此诊断指标使用最近可用的完整 7 天周期。

### Step 3. 诊断数据采集

> **工具边界**：Agent 只运行 `workctl workflow chat-analysis collect-diag-data` 并读取其预计算输出；不调用、枚举或重建其他诊断命令。

#### Phase 0：本地缓存检查

目标文件路径：
```
DELIVERY_ROOT_ABS/data/diag_data.json
```

**缓存命中判定**：按 `DELIVERY_ROOT_ABS/data/diag_data.json` 查找候选文件，读取 JSON 后仅当以下条件全部满足时才算完整缓存命中，直接读取并跳到 Phase 2（**无需透露缓存命中信息**）：
1. `meta.partial === false`
2. `meta.startDate` 等于本次最终查询开始日期（最终 `end-date` 向前 6 天）
3. `meta.endDate` 等于本次最终查询的 `end-date`
4. `meta.totalDays === 7`
5. 同时存在全量买家键 `shop.table_1_1`、`account.table_2_1` 和 L1+ 买家键 `shop.table_1_1_l1plus`、`account.table_2_1_l1plus`；键可以对应空结果，但不得缺失

**缓存周期不匹配**：候选文件满足 `meta.partial === false`、`meta.totalDays === 7` 且四个全量/L1+ 预计算键齐全，但 `meta.startDate` / `meta.endDate` 与本次最终查询范围不一致时，视为过期缓存。必须先展示缓存的实际 `meta.startDate ~ meta.endDate`，询问用户使用历史缓存还是刷新采集；用户未确认前禁止读取其业务数据或输出周报，选择历史缓存后报告必须标注其真实周期，禁止伪装成本次目标周期。
**缓存未命中**：不存在候选文件，或候选文件为 `meta.partial === true`、`meta.totalDays !== 7`、缺少 `meta.startDate` / `meta.endDate`、缺少任一全量/L1+ 预计算键、无法解析时，进入 Phase 1 运行采集 workflow。
**partial 文件处理**：`meta.partial === true` 表示部分数据缺失、无数据或返回天数不足，只能作为降级说明依据，禁止当作完整缓存复用。
**强制刷新**：用户说 "强制刷新"、"重新采集" 时，跳过缓存直接重新采集。

#### Phase 1：运行采集 workflow

```bash
workctl workflow chat-analysis collect-diag-data --end-date <end_date_yyyy_mm_dd> --output-dir data --format json
```

workflow 查询以 `end-date` 结束的连续 7 天并完成预计算。Agent 只消费其公开输出：`DELIVERY_ROOT_ABS/data/diag_data.json`，并通过 `meta.partial` 判断数据是否完整。

#### Phase 2：读取预计算输出

workflow 完成后，从 JSON 返回中的 `output_file` 读取本次生成的 `DELIVERY_ROOT_ABS/data/diag_data.json`，其中包含周报表格的完整预计算数据：

读取 `meta.startDate / meta.endDate / timezone / dataLatencyDays / dataAvailabilityRule`。其中 CLI 固定输出 `timezone=Asia/Shanghai`、`dataLatencyDays=2`、`dataAvailabilityRule=T+2`；最终报告的实际诊断周期必须取 `meta.startDate / meta.endDate`，不能沿用用户请求日期替代。

- **`shop.table_1_1`** → 表1.1 全量买家店铺接待核心指标（原有键保持不变）
- **`shop.table_1_1_l1plus`** → 表1.2 L1+ 买家店铺接待核心指标
- **`account.table_2_1`** → 表2.1 全量买家业务员接待核心指标（原有键保持不变）
- **`account.table_2_1_l1plus`** → 表2.2 L1+ 买家业务员接待核心指标
- **`qualityCheck.table_2_2`** → 表2.3 业务员质检问题分布（含各客服的各类质检问题计数）

**⚠️ 重要：Agent 必须直接使用 JSON 文件中的预计算值填充报告表格，禁止自行重新计算或修改数值。**

**数值口径**：`replyTime` 的单位固定为小时，workflow 返回的预计算值直接展示，禁止乘除换算；`replyTime=0` 是可参与平均计算的有效值，`fiveMinReplyRate=0` 表示没有买家在 5 分钟内获得极速回复，二者都不得当成空值或「暂无数据」。

### Step 4：数据汇总与分析

#### 3.1 店铺维度汇总（诊断数据）

分别读取两个预计算键，表格结构相同但买家范围不同：

- `shop.table_1_1`：全量买家
- `shop.table_1_1_l1plus`：L1+ 买家

每个指标条目包含：`value`（本周数据）、`industryTop`（行业优秀）、`industryAvg`（行业平均）、`rating`（评级 emoji）。

**表1.1 全量买家店铺接待核心指标**：
```
| 指标 | 本周数据 | 行业优秀 | 行业平均 | 评级 |
|------|---------|---------|---------|------|
| 5分钟回复率 | {fiveMinReplyRate.value} | {fiveMinReplyRate.industryTop} | {fiveMinReplyRate.industryAvg} | {fiveMinReplyRate.rating} |
| 平均回复时间(小时) | {replyTime.value} | {replyTime.industryTop} | {replyTime.industryAvg} | {replyTime.rating} |
| 深度沟通买家占比 | {buyerAb3Rate.value} | {buyerAb3Rate.industryTop} | {buyerAb3Rate.industryAvg} | {buyerAb3Rate.rating} |
```

**表1.2 L1+ 买家店铺接待核心指标**：使用 `shop.table_1_1_l1plus`，按与表1.1完全相同的列和指标顺序填入另一张表，标题必须明确标注「L1+ 买家」，不得与全量买家数据混合。

> **注意**：列头固定为「指标 / 本周数据 / 行业优秀 / 行业平均 / 评级」，不得改写为「您的店铺」「行业优秀(Top20%)」「评价」等变体。两张表的指标行均按模板顺序：5分钟回复率 → 平均回复时间(小时) → 深度沟通买家占比，不引入其他指标名称（如「买家回头率」）。评级列只填写 ⭐/✅/⚠️/❌ 符号，不加文字说明。`replyTime` 直接按小时展示，不做单位换算。

#### 3.2 账号维度汇总（诊断数据）

分别读取两个预计算键，表格结构相同但买家范围不同：

- `account.table_2_1`：全量买家
- `account.table_2_1_l1plus`：L1+ 买家

每个客服条目包含：
- `name`：客服名称
- `newBuyerNum`：新买家总数（7天累计）
- `fiveMinReplyRate.value`：5分钟回复率（7天均值，已格式化为百分比）
- `replyTime.value`：回复时间（7天均值，单位小时，直接展示，不换算；值为 0 时仍为有效数据）
- `buyerAb3Rate.value`：深度沟通率（7天均值，已格式化为百分比）

**表2.1 全量买家业务员接待核心指标**：
```
| 客服 | 新买家数 | 5分钟回复率 | 回复时间(小时) | 深度沟通率 |
|------|---------|------------|---------------|-------|
| {name} | {newBuyerNum} | {fiveMinReplyRate.value} | {replyTime.value} | {buyerAb3Rate.value} |
```

**表2.2 L1+ 买家业务员接待核心指标**：使用 `account.table_2_1_l1plus`，按与表2.1完全相同的列填入另一张表，标题必须明确标注「L1+ 买家」。全量买家与 L1+ 数据不得合并、相减或互相补值。

#### 3.3 聊天质检汇总（诊断数据）

**直接从 `diag_data.json` 的 `qualityCheck.table_2_2` 读取预计算数据**，无需自行汇总。

每个客服条目包含：`name`、`totalRecords`（质检记录数）、`notFollow`（未按规范）、`onlyHi`（仅打招呼）、`rcTooShort`（回复过短）、`repeatReply`（重复回复）、`replyOver12h`（超时回复）。

**直接填入表格**：
```
| 客服 | 质检记录数 | 未按规范 | 仅打招呼 | 回复过短 | 重复回复 | 超时回复 |
|------|-----------|---------|---------|---------|---------|---------|
| {name} | {totalRecords} | {notFollow} | {onlyHi} | {rcTooShort} | {repeatReply} | {replyOver12h} |
```

当 `meta.partial === false` 且 `qualityCheck.table_2_2` 为空数组时，这是完整的零问题结果，必须输出「本周期未发现质检问题（0 条）」，不得填写「暂无数据」或展示异常提示。只有 workflow 对应模块调用错误或 `meta.partial === true` 且质检模块不完整时，才按数据缺失处理。

### Step 5：生成周报

周报模板详见 [weekly-report-template.md](weekly-report-template.md)

## 工具权限

本Skill使用以下 workflow：

**账号权限预检与诊断数据采集**
- `workctl workflow chat-analysis resolve-id` — 生成当前登录账号、管理员标记和下挂账号身份文件
- `workctl workflow chat-analysis collect-diag-data` — 账号、店铺、质检诊断数据采集与预计算

> **注意**：底层三个诊断接口均不需要 aliId 参数；Step 1 只读取身份文件中的 `CURRENT_ADMIN`，不把 `CURRENT_SELF_ALIID` 作为诊断接口入参。

## 最佳实践

### 诊断数据查询
1. **workflow 采集**：只调用 `workctl workflow chat-analysis collect-diag-data`，不拆解其内部采集过程
2. **本地缓存**：只有 `meta.partial === false`、日期范围精确匹配、`meta.totalDays === 7` 且四个全量/L1+ 预计算键齐全时才可直接读取；日期不一致时按过期缓存处理并先征得用户确认，其他条件不满足时按未命中处理
3. **预计算数据**：workflow 输出文件已包含全量买家和 L1+ 买家两套周报指标，Agent 按对应键直接读取填表，**禁止自行重新计算**
4. **零值处理**：`fiveMinReplyRate=0` 和 `replyTime=0` 均为有效业务值，必须原样展示；`replyTime` 单位为小时，不换算
5. **错误处理**：workflow 返回字段为空或标记无数据时，对应字段输出为「暂无数据」；但 `meta.partial === false` 时空的 `qualityCheck.table_2_2` 表示本周期质检问题为 0 条，不属于缺失
6. **输出路径**：从 workflow 返回 JSON 的 `output_file` 字段读取，不自行拼接最终 hash 文件名

## 使用示例

### 示例：生成周报

**用户**："帮我生成上周的客服周报"

**执行步骤**：

1. **账号权限检查**：确保本轮已执行一次 `resolve-id` 并读取固定身份文件；仅当 `CURRENT_ADMIN == true` 时继续。
2. **确定截止日期**：最大可用 `end-date` 为当前北京时间日期减 2 天，实际开始日期为最终 `end-date` 向前 6 天。
3. **诊断数据采集**：
   - 检查缓存：`DELIVERY_ROOT_ABS/data/diag_data.json`；仅当 `meta.partial === false`、`meta.startDate === <actual_start>`、`meta.endDate === <actual_end>`、`meta.totalDays === 7` 且四个全量/L1+ 预计算键齐全时可命中
   - 运行 `workctl workflow chat-analysis collect-diag-data --end-date <actual_end> --output-dir data --format json`，CLI 自动推导实际开始日期
   - 读取 workflow JSON 返回的 `output_file` 指向的 `diag_data.json`（含全量买家、L1+ 买家和质检预计算数据）
4. **汇总分析**：直接使用诊断 JSON 中的预计算值填充表格。
5. **输出周报**。

## 输出要求

1. **不显示aliId**：报告中不要出现aliId、账号ID等技术细节，直接呈现报告内容
2. **用户友好**：使用商家可理解的业务语言，避免技术术语
3. **直接输出**：无需说明"已为您生成报告"等提示语，直接展示报告正文
4. **模块化结构**：整体接待数据 → 业务员接待分析 → 业务员质检分析 → 总结与改进建议
5. **不透露文件操作**：**严禁**在前端回复中提及任何文件保存路径、文件名、目录结构，也不要透露正在保存/读取/删除文件等操作细节。所有文件操作均为内部流程，对用户完全透明不可见。
6. **🚫 严禁编造数据**：报告中所有数值均必须来源于 workflow 的真实返回，**禁止使用任何估算、假设、示例值或凭空捏造的内容填充报告**。若数据缺失，一律填写「暂无数据」。
7. **日期差异必须置顶说明**：实际诊断周期与用户请求周期不一致时，报告标题之后、任何指标表格之前必须依次展示用户请求周期、实际诊断数据周期和 T+2 原因；该说明不得只出现在执行过程、脚注或报告末尾。

## 注意事项

**诊断数据**：
1. 只调用 `workctl workflow chat-analysis collect-diag-data`，不传 aliId 或其他诊断参数
2. `end-date` 必须满足北京时间 T+2；报告固定覆盖截至 `end-date` 的连续 7 天
3. workflow 返回字段为空或标记无数据时，对应字段输出为「暂无数据」；唯一例外是 `meta.partial === false` 且 `qualityCheck.table_2_2` 为空，此时输出「本周期未发现质检问题（0 条）」
4. `replyTime` 的单位为小时，直接展示 workflow 返回值；`replyTime=0`、`fiveMinReplyRate=0` 都是有效值

**数据一致性**：
5. 报告周期必须使用 workflow 返回的 `meta.startDate` / `meta.endDate`，不得自行改写
6. `shop.table_1_1`、`account.table_2_1` 固定代表全量买家；带 `_l1plus` 后缀的新键固定代表 L1+ 买家，不得混用

**🚫 禁止编造**：
7. **任何情况下都不得凭空捏造数据**：包括但不限于客服姓名、回复率、回复时长等所有字段。若 workflow 返回为空，按上述空值和空质检规则处理。
8. 示例表格中的占位数字（如 `45.34%`、`~64%`）**仅为格式示意，绝不能直接搬入报告**——报告中每个数字都必须是 workflow 的实际返回值。

## 错误处理与降级交付

账号权限门禁成功后，如果 `collect-diag-data` workflow 失败、返回错误或额度受限，**禁止只说"无法生成"**，必须按以下降级路径输出可用产物。账号权限门禁自身失败不适用数据降级：

- **账号权限门禁失败：** `CURRENT_ADMIN != true`，或 `resolve-id` 出现认证/权限错误、业务校验失败、身份文件缺失/hash/字段校验失败时，按 Step 1 立即停止。不读取或展示旧周报缓存，不输出空白周报模板，也不要求用户手工提供 AliID 绕过门禁。

- **`collect-diag-data` 整体失败：** 仅瞬态只读错误可按共享规则重试一次；认证、权限或业务校验错误不自动重试。允许重试后仍失败时：
  - 告知用户具体错误（错误类型、stderr 或返回 JSON 中的关键字段）。
  - 检查 `data/` 目录是否存在 `meta.partial === false`、`meta.totalDays === 7` 且四个全量/L1+ 预计算键齐全的更早周期缓存。若有，告知用户"本次目标周期采集失败，现有完整缓存周期为 YYYY-MM-DD 至 YYYY-MM-DD"，并提供"使用旧缓存"和"稍后重试"两个选项；用户未明确选择前，不读取旧缓存生成报告。
  - 用户选择"使用旧缓存"时，报告周期必须使用缓存中的 `meta.startDate` / `meta.endDate`，并在报告顶部标注"⚠️ 本次目标周期采集失败，以下为 YYYY-MM-DD 至 YYYY-MM-DD 的历史缓存数据"，禁止把旧缓存标成目标周期。
  - 若无符合上述完整性条件的历史缓存，或用户拒绝使用旧缓存，输出**周报骨架模板**（来自 `weekly-report-template.md`），所有数据列填「暂无数据」，并在报告顶部标注"⚠️ 数据采集失败，本报告为空白模板，请刷新后重新生成"。

- **workflow 返回部分数据（输出 JSON 中 `meta.partial === true`）：** 严禁因部分缺失放弃整份周报，也禁止把该文件作为完整缓存复用。
  - 已成功的模块（如店铺维度成功 + 业务员维度失败）正常输出。
  - 失败的模块表格保留列结构，所有单元格填「暂无数据」，并在表上方追加"⚠️ 本模块数据异常，建议明日重试"。
  - 报告末尾"总结与改进建议"中明确"由于 X 模块数据缺失，本周报建议仅基于 Y/Z 模块得出，结论可能不完整"。

- **质检结果为空：** 当 `meta.partial === false` 且 `qualityCheck.table_2_2` 为空数组时，输出「本周期未发现质检问题（0 条）」并正常生成周报，不触发异常或降级提示。只有对应调用错误或 partial 时才写「暂无数据」。

- **缓存命中但已过期（Phase 0 发现完整历史缓存的 `meta.startDate` / `meta.endDate` 与本次最终查询范围不一致）：** 不要静默使用旧缓存。先告知用户"最新缓存周期为 YYYY-MM-DD 至 YYYY-MM-DD，是否要刷新采集？"，并提供"使用旧缓存"和"刷新采集"两个选项；用户未明确选择前不输出报告。用户选择"使用旧缓存"时，报告周期必须使用缓存中的 `meta.startDate` / `meta.endDate`，并在报告顶部明确标注实际历史周期，禁止把旧缓存标成目标周期。

- **额度/权限不足：** 若 workflow 返回额度或权限不足，立即告知用户诊断数据暂时无法采集，并给出兜底路径："请在管理后台手动查看本周指标"，**禁止把部分数据假装成完整周报**。

- **空数据周（用户处于淡季或未开通服务）：** 若 workflow 返回的所有诊断模块均为空，明确输出"本周无客服接待记录"+"可能原因：未开通客服服务/账号未授权/统计周期内确实无询盘"，并附下一步操作建议（如开通服务入口或调整查询时间范围）。
