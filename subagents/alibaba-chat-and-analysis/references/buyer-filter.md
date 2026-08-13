# 买家筛选与会话定位

基于一份经校验的 Ready dataset 筛选买家、定位指定会话并物化 buyer 快照。本流程只做确定性字段筛选和预定义消息行为匹配；消息先后、因果、客户阶段和跟进优先级进入 `store-analysis.md`。

## 全局约束

- 原始数据入口只能是 `read-ready` 返回的真实 `readyManifestFile`、同一次 `readyToken`，以及同一回执的顶层 `request/provenanceStatus/terminalStatus/partial/warnings/failures`。
- 所有 Ready 筛选命令使用 `--ready-manifest-file <绝对路径> --ready-token <token>`；Ready 原始文件保留在外部 session Ready 目录，只有 compact、filter 和 buyer 等派生产物写入 delivery。
- conversation 字段条件只使用 `filter-conversations`；消息字面行为只使用 `filter-messages`。
- 禁止用 grep、jq、Python、Node、awk、shell 或读取 compact 后手工筛选。
- 新下载只按 `conversation-history.md` 或 `msg-history.md` 执行单次 async 提交与同任务 status 轮询；失败不重提、不调用 retry。
- 任何最终筛选结果为 0 时立即说明并退出，不转用其他字段、消息或底层接口兜底。
- `filter-conversations` 只使用同一条命令中的 canonical CLI flags，不创建参数文件；`filter-messages` 参数文件和所有筛选/物化输出都使用 `DELIVERY_ROOT_ABS` 下的绝对路径。
- contact、seller 和 conversation ID 始终保持 string，禁止转成 JavaScript number。买家身份优先且固定使用 `contactAliId`：同一 AliID 的多个会话归入同一买家，同名但 AliID 不同的买家不得合并。

## Step 1：准备 Ready 数据

根据任务所需字段选择数据：

- 本 Plugin 的新下载固定使用 `messages=true` 的完整 Ready dataset；仅 conversation 字段筛选也不改成 `messages=false`。
- 包含消息行为筛选时直接消费同一份 `readyManifestFile + readyToken`。
- 顶层 `request` 必须与本轮账号、时间范围和 include 完全一致。范围变化时创建新 ARID。
- 使用 `read-ready` 顶层 `provenanceStatus`、`terminalStatus`、`partial` 和 `warnings` 判断续接完整性；status 投影和 `read-ready.status` 都不能覆盖 manifest-bound partial。`provenanceStatus=legacy_missing` 时不得声称完整；`terminalStatus=partial_ready` 时必须披露。具体失败明细只使用顶层 `failures`，失败数量固定为 `read-ready.failures.length`。

先通过受控 adapter 核对实际会话数。实际会话为 0 时回复“指定账号和时间范围内没有查询到会话”并退出。需要消息时，以消息 adapter 返回的 `count` 作为本轮 `totalMessages`；为 0 则回复“指定账号和时间范围内没有查询到消息”并退出。

## Step 2：选择筛选层级

严格先判断 conversation 字段，再判断 message behavior。

### 2.1 Conversation 字段白名单

| 用户条件 | canonical key | 匹配规则 |
|---|---|---|
| 商家有未读消息 | `unread` | `unreadMessageCount > 0` |
| 商家未读数不少于 N | `min-unread-count` | 大于等于正整数 N |
| 最近 N 小时活跃 | `since-hours` | 按 `conversationModifyTime`；与其他 since 互斥 |
| 最近 N 天活跃 | `since-days` | 按 `conversationModifyTime`；与其他 since 互斥 |
| 指定日期后活跃 | `since-date` | 北京时间该日 00:00 后；与其他 since 互斥 |
| 最近 N 天新询盘 | `new-inquiry-within-days` | 按 `conversationCreateTime` |
| 国家 | `country` | Ready `country` 大小写不敏感精确匹配 |
| 买家等级 | `contact-level` | Ready `contactLevel` 大小写不敏感精确匹配；空字符串合法但不命中 |
| 买家名称 | `contact-name` | 只按 Ready `contactName` 大小写不敏感包含 |
| 买家 AliID | `contact-ali-id` | 字符串精确匹配 |
| 买家 Login ID | `contact-login-id` | 大小写不敏感精确匹配 |
| 商家 AliID | `seller-ali-id` | 字符串精确匹配 |
| 会话标签 | `tag`、`tag-match` | Ready `tags` 为 string array；空数组合法；支持 any 或 all |

“新询盘”固定使用 `conversationCreateTime`，不能进入消息层。多个 conversation 条件在同一次命令中按 AND 组合。

最新 Ready v1 不提供稳定的 `sellerName` 或 `sellerLoginId` 字段，因此本流程不使用 `seller-name`、`seller-login-id`。用户要求这两个条件时明确说明“当前 Ready 数据不支持该筛选字段”并结束，不能当作 0 命中，也不能换字段试探。

`chatLink`、`contactEmail`、`stage`、产品、报价、样品、物流、付款、意向、客户阶段、跟进状态、消息先后或因果不属于当前筛选白名单。只有下方行为字典可表达的字面主题才能进入消息层。

`contactLevel=""`、`tags=[]` 是字段存在时的合法空值，不得补齐或解释成 schema 缺失。最近活跃固定读取 `conversationModifyTime`；`lastActiveTime`、`latestMessageTimestamp` 只用于展示或一致性核对。conversation 的 `latestMessage` 可能只含 `sendTime/timestamp`，绝不能用于价格、样品、物流、付款或意向判断。

### 2.2 消息行为白名单

| categoryId | behaviorId |
|---|---|
| `product_consultation` | `product_inquiry`, `product_detail_request`, `specification_inquiry`, `application_inquiry`, `comparison_request`, `recommendation_request` |
| `pricing_negotiation` | `price_inquiry`, `quotation_request`, `discount_request`, `price_negotiation`, `target_price_stated`, `budget_stated` |
| `purchase_quantity` | `purchase_quantity_stated`, `moq_inquiry`, `moq_negotiation`, `trial_order_intent`, `bulk_purchase_intent` |
| `sample` | `sample_request`, `free_sample_request`, `sample_price_inquiry`, `sample_shipping_inquiry`, `sample_feedback` |
| `customization` | `customization_request`, `logo_customization_request`, `oem_odm_request`, `packaging_request`, `design_request` |
| `inventory_supply` | `stock_inquiry`, `availability_inquiry`, `urgent_supply_request`, `production_capacity_inquiry`, `recurring_supply_request` |
| `order` | `order_intent`, `purchase_order_request`, `order_confirmation`, `payment_ready`, `order_change_request`, `order_cancellation` |
| `delivery_logistics` | `lead_time_inquiry`, `delivery_deadline_stated`, `shipping_cost_inquiry`, `shipping_method_inquiry`, `incoterm_inquiry`, `destination_provided`, `tracking_request` |
| `payment_trade_terms` | `payment_method_inquiry`, `payment_terms_request`, `deposit_negotiation`, `letter_of_credit_request`, `invoice_request` |
| `certification_compliance` | `certificate_request`, `test_report_request`, `compliance_inquiry`, `factory_audit_request`, `document_request` |
| `external_communication` | `external_contact_request`, `external_contact_shared`, `phone_call_request`, `video_meeting_request`, `email_contact_request` |
| `business_cooperation` | `distribution_inquiry`, `exclusive_agency_request`, `long_term_cooperation_intent`, `private_label_request`, `market_exclusivity_request` |
| `after_sales_exception` | `quality_complaint`, `damaged_goods_report`, `wrong_product_report`, `refund_request`, `replacement_request`, `negative_feedback` |
| `communication_engagement` | `follow_up_request` |

选择规则：

1. 能明确命中子行为时传一个或多个 `behavior-id`。
2. 只能确定大类时传 `behavior-category`。
3. 多个行为默认 `behavior-match-mode=any`；只有用户明确要求同时出现才用 `all`。
4. 只检查 buyer 的 `content`；只有消息对象不存在 `content` 字段时才兼容旧 `text`。若两者同时存在且不同，必须使用 `content`。
5. Agent 不生成、翻译或补充关键词。

任意产品自由词、数值阈值、否定/反事实、事件后未回复、先后和因果关系不能用本命令得出精确结论。无法映射时说明“该筛选条件目前暂不支持”并结束。

## Step 3：Conversation 筛选

仅当存在 conversation 字段条件、即将执行
`filter-conversations` 时调用：

```bash
workctl workflow chat-analysis generate-filter-id --format json
```

无 conversation 前置条件、直接执行 `filter-messages` 时，
不调用 `generate-filter-id`。

使用返回的 8 位小写字母数字 `filter_id`，把本轮全部 conversation 条件直接映射为 Step 2.1 表中的 canonical CLI flags，并在一条命令中执行。示例：

```bash
workctl workflow chat-analysis filter-conversations --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --output-dir '<DELIVERY_ROOT_ABS/sessions 的绝对路径>' --filter-id '<8位filter_id>' --filter-description '最近 7 天新询盘且国家为 US' --new-inquiry-within-days 7 --country 'US' --format json
```

- `unread` 只在用户要求商家未读会话时传 `--unread`，并且只使用 conversation 的 `unreadMessageCount`；不得累计 message `isRead=false` 重算，也不得传虚假的 `false` 默认值。其他未选择条件同样不传空字符串、`0` 或猜测默认值。
- 每个 tag 分别传一次 `--tag '<tag>'`；多个 tag 的匹配方式使用一次 `--tag-match 'any'` 或 `--tag-match 'all'`。
- 字符串条件必须作为一个完整参数安全引用，AliID 保持纯数字 string。命令只能包含 Step 2.1 白名单中的实际条件。
- 禁止给 `filter-conversations` 传 `--json-file`、`--params-file` 或创建任何会话筛选参数文件；也禁止在参数中传旧输入文件。
- 后续新增 conversation 条件时，基于同一份 Ready 数据重新提交“此前条件 + 新条件”的完整 AND 条件，并使用新 filter ID；不得覆盖旧 session。

结果处理：

- `count=0`：说明当前账号和时间范围无匹配，立即退出。
- 指定买家命中 1 个：继续。
- 指定买家命中多个：只展示命令返回的候选联系人、AliID、国家和最后活跃时间，等待用户选择。
- `partial`：保留 Ready provenance 和筛选命令的失败披露，基于已确认命中项继续。

用户提供 AliID 时只用 `contact-ali-id`；提供名称时只用 `contact-name`。不得反复换字段试探。

若没有 message 条件，直接进入 Step 5 的 conversation-only 物化。若还有 message 条件，将命令返回的精确 `output_file` 作为 Step 4 的范围限制。

## Step 4：消息行为筛选

写入：

```text
DELIVERY_ROOT_ABS/.runtime/chat-analysis/params/filter-messages.json
```

示例：

```json
{
  "filter-description": "询问过价格或样品的买家",
  "behavior-id": ["price_inquiry", "sample_request"],
  "behavior-match-mode": "any"
}
```

无 conversation 前置条件：

```bash
workctl workflow chat-analysis filter-messages --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --json-file '<参数文件绝对路径>' --format json
```

有 conversation 前置条件：

```bash
workctl workflow chat-analysis filter-messages --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --conversation-file '<filter-conversations 返回的 output_file 绝对路径>' --json-file '<参数文件绝对路径>' --format json
```

CLI 从 Ready v1 的 `content` 做固定字典匹配，按最终 conversation IDs 输出 delivery 内配对的 conversation/message 结果。Agent 不传 Ready message 文件，也不手工关联。

处理规则：

- 命中 0：告知没有符合条件的买家，立即退出。
- `partial_success`：可继续物化已确认命中的 buyer，但最终顶层状态保持 partial，并说明失败项可能导致漏筛。
- 实际消息总数为 0：告知指定范围内没有消息并退出。
- conversations 与 message groups 不要求 1:1。某些会话没有消息组是合法情况：它们保留在 conversation 结果中，但自然不会命中消息行为；不得 inner join 删除、补拉或猜测。

## Step 5：物化 buyers

每次最终筛选只物化一次。

执行 `finalize-filter-buyers` 时，`--conversation-file` 和
`--filter-id` 必须原样取自生成最终 conversation 文件的
同一次成功筛选回执。

Conversation-only：

```bash
workctl workflow chat-analysis finalize-filter-buyers --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --conversation-file '<filter-conversations 返回的 output_file 绝对路径>' --filter-id '<filter_id>' --format json
```

此模式仍用同一 manifest/token 校验 conversation 来源；每个 buyer 只包含 conversation 产物，是合法终态。

需要消息：

```bash
workctl workflow chat-analysis finalize-filter-buyers --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --conversation-file '<最终 conversation 文件绝对路径>' --filter-id '<filter_id>' --format json
```

CLI 按最终 conversation IDs 从同一 Ready dataset 物化完整消息；manifest file + token 替代旧消息文件参数。不得逐 buyer 联网补拉，不得再次物化。

CLI 以 `contactAliId` 作为稳定买家身份：相同 `contactAliId` 的多个会话写入同一 buyer，`contactName` 相同但 `contactAliId` 不同的记录必须分别物化。

产物位于：

```text
DELIVERY_ROOT_ABS/sessions/{filter_id}/
├── filters/
├── buyers/
│   └── {contactAliId}_{contactName}/
│       ├── conversations.json
│       ├── conversations.compact.md
│       ├── messages.json
│       └── messages.compact.md
└── seller_reply/
```

message 文件仅在需要消息的终态存在。只使用命令返回的精确路径；不得猜文件名。

## Step 6：展示

```markdown
## 买家筛选结果

取数周期：北京时间 **<start> ~ <end>**
筛选条件：<用户条件>
命中 **X** 个买家：

| 序号 | 联系人 | 对接账号 | 等级 | 国家 | 意向信号 | 关键信息 | 商家未读数 | 最后活跃 |
|---|---|---|---|---|---|---|---|---|
| 1 | Nancy Hu | 本账号 | L4 | CN | — | country=CN | 0 | 2026-07-21 20:03 |
```

- 普通字段筛选的意向信号填 `—`。
- 消息行为筛选的关键信息只填写实际命中的 behaviorId。
- 单账号显示“本账号”；多账号使用受信 conversation 的 `sellerAliId` 区分，不解析 URL。
- `read-ready.terminalStatus=partial_ready` 或筛选为 partial 时，必须披露严格等于 `read-ready.failures.length` 的下载失败数量、原因和可能漏筛。
- 不展示 token、`.accio` 路径、manifest 或 Ready 原始文件。

筛选后要生成回复时读取 `seller-reply/seller-reply.md`，并复用已物化的 buyer 数据。
