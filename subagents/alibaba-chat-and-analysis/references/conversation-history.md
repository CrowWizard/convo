# 会话列表获取

获取阿里国际站 IM 会话列表。标准下载始终创建同时包含 conversations 和 messages 的完整 Ready 快照；本流程只展示会话，需要读取消息正文时继续按 `msg-history.md` 消费同一份 Ready 数据。

## 强制执行模型

- async `run` 必须首先使用 inline `--request`，不得因 Windows/PowerShell 环境预先拒绝；全程最多形成一个 accepted lifecycle。inline 明确发生本地传输解析失败时，宿主 Hook 进入 `[CHAT_ANALYSIS_REQUEST_TRANSPORT_RECOVERY_READY]`；可 corrected inline retry 一次，仍明确失败再 file fallback 一次，或直接 file fallback。
- 只按 accepted 回执的 `pollAfterMs + pollCommandArgs` 查询同一任务；Ready 后至多调用一次 `read-ready`，校验成功后为本 lifecycle 调用一次旁路统计诊断。
- accepted 后禁止任何 transport retry。未进入 transport recovery ready 时禁止重提；始终禁止新 ARID、第二次 corrected inline retry、第二次 file fallback、全局 async/task 命令或 shell 轮询脚本。
- 禁止调用旧会话/消息下载 workflow、底层 IM MCP、游标分页接口或任何兜底下载方式。
- 下载失败时直接披露本次返回的失败信息并退出；唯一例外是 inline 提交进入明确的 transport recovery ready。不自动扩大账号或日期，不改变 canonical Request。
- Ready 原始数据保存在 CLI 返回的 `storeRoot` 所指默认 session 数据目录，通常位于 `~/.accio` 且在工作目录之外。Agent 只把 run 返回的精确 `storeRoot` 用于同一 status，以及 `read-ready` 成功后同一 lifecycle 的一次 `read-acquisition-stats` 只读诊断；Ready 后把 status 返回的三元组原样传给一次 `read-ready`。
- `read-ready` 返回绝对 `readyManifestFile`、`readyDir` 和 `artifactFiles`；原始文件只留在该 Ready 目录，不复制到 delivery。后续 workctl consumer 只接收同一份 `readyManifestFile + readyToken`，Agent 只按 `artifactFiles` 精确读取，不遍历目录、不猜文件名。

## Step 1：确定时间和账号范围

未指定时间时使用北京时间最近 7 天。时间预检和最长范围遵循 `prompt.md`。

本次 SubAgent 任务第一次需要账号身份时，无论用户是否已经明确账号范围，都必须执行以下命令：

```bash
workctl workflow chat-analysis resolve-id --output-file '<DELIVERY_ROOT_ABS>/resolvedId/account_identity.json' --format json
```

命令内部调用并解析 member list，原子写入固定文件。只接受成功 v2 JSON 回执中的精确 `identityFile` 和 `identitySha256`，路径必须等于本轮实际 `DELIVERY_ROOT_ABS/resolvedId/account_identity.json`；随后读取该文件，并校验 `schemaVersion=1`、`CURRENT_SELF_ALIID` 为 1–20 位纯数字 JSON string、`CURRENT_NAME` 为 string、`CURRENT_ADMIN` 为 boolean、`otherMembers` 为下挂账号数组、`hasOtherMembers` 与数组是否非空一致。保持每个 AliID 的十进制文本原值，不得经过 JavaScript Number、浮点运算或科学计数法转换；`CURRENT_SELF_ALIID` 加 `otherMembers[*].aliId` 去重后得到本轮受信的 `MEMBER_ALI_IDS`。不得使用成员名称、URL、conversationId、联系人或历史文件补账号。当前任务后续账号相关步骤一律重新读取该文件，不直接调用或解析 member list，也不重复执行 `resolve-id`。文件缺失、hash/字段无效、认证/权限/命令失败时，直接说明并退出；不重试，也不进入下载。

按成员数量和用户表达选择最终 `SELECTED_ACCOUNT_IDS`：

- `hasOtherMembers=false`：直接选择 `CURRENT_SELF_ALIID`，不询问。
- 存在多个账号，且用户已明确说“我的买家”“当前账号”：只选择 `CURRENT_SELF_ALIID`。
- 存在多个账号，且用户已明确说“店铺所有账号”“全部子账号”“整个店”：选择全部 `MEMBER_ALI_IDS`。
- 存在多个账号，但用户没有说明范围：使用 `ask_user` 在“当前账号”和“全店所有账号”之间询问一次，按用户选择继续。

未说明范围时只允许发起下面这一次询问；用户已明确当前账号或全店时不得重复询问：

```json
{
  "mode": "chat",
  "question": "检测到当前店铺有多个账号，请问要查询当前登录账号，还是全店所有账号？",
  "quickReplies": ["当前账号", "全店所有账号"]
}
```

最终 `SELECTED_ACCOUNT_IDS` 必须是包含 1–200 个唯一 AliID string 的非空数组。选择全店但成员超过 200 个时，说明当前下载上限并退出，不静默截断；用户选择前不得提交下载。

## Step 2：构造 canonical Request，默认 inline

先使用 `workctl workflow chat-analysis get-date --format json` 取得 `timestamp_ms`，构造新的 ID，例如 `ca-<timestamp_ms>-messages`。每次新下载都使用新 ID；不得用同一 ID 改变日期、账号或 include。

```json
{
  "analysisRequestId": "ca-<timestamp_ms>-messages",
  "scope": {
    "domain": "icbu",
    "accountIds": ["<selectedAliId1>", "<selectedAliId2>"]
  },
  "timeRange": {
    "startDate": "YYYY-MM-DD",
    "endDate": "YYYY-MM-DD",
    "timezone": "Asia/Shanghai"
  },
  "include": {
    "conversations": true,
    "messages": true
  },
  "policyProfile": "messageShardInteractive"
}
```

`accountIds` 必须逐项写入 `SELECTED_ACCOUNT_IDS`：单账号时数组只保留一个元素，全店时写入全部已选择的成员，不得把逗号拼接列表作为一个元素，也不得把示例占位符原样传入。ID 必须保持 JSON string。先在内存中固定唯一的 canonical Request，并优先通过 inline `--request` 传入；Request fallback 文件只允许由宿主 Hook 在明确的 inline 传输解析失败后创建。

## Step 3：异步提交并查询同一任务

执行一条裸 `workctl` 命令；此步骤不要求 shell 的 `cwd` / `workdir` 等于 `DELIVERY_ROOT_ABS`：

```bash
workctl workflow chat-analysis run --request '{"analysisRequestId":"ca-<timestamp_ms>-messages","scope":{"domain":"icbu","accountIds":["<selectedAliId1>","<selectedAliId2>"]},"timeRange":{"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","timezone":"Asia/Shanghai"},"include":{"conversations":true,"messages":true},"policyProfile":"messageShardInteractive"}' --storage-scope accio-session --mode async --max-run-seconds 1200 --format json
```

inline 提交返回 `status=accepted` 后，不创建 Request 文件，直接进入同一任务轮询。若 inline Request 在 CLI 本地明确发生 shell/JSON 参数传输或解析失败且未返回 accepted，宿主 Hook 会保存 canonical Request、准备固定文件并返回以下 ready 状态；它不是额外授权环节：

```text
[CHAT_ANALYSIS_REQUEST_TRANSPORT_RECOVERY_READY]
```

Agent 不自行判断授权或根据普通错误文本触发 recovery。timeout、断连、无有效回执、结果不明，以及账号、时间、include、权限、网络或业务校验失败都不进入 recovery。所有 recovery 必须保持同一 ARID 和同一 canonical Request。收到 ready 状态后，可以用修正 quoting 的同一完整 Request 执行一次 corrected inline retry，也可以直接使用固定的 `DELIVERY_ROOT_ABS/chat-analysis-request.json`；inline retry 再次明确传输失败时才进入 `[CHAT_ANALYSIS_REQUEST_FILE_FALLBACK_READY]`。Hook 已准备文件时 Agent 不得改写；若 Hook 明确报告写入失败，Agent 直接用文件写入工具把同一 canonical Request 写入该固定绝对路径后执行 fallback，无需任何额外授权。文件路径、JSON 或 canonical 校验未通过时 workctl 尚未启动，不消耗 fallback 配额，按错误修正后继续；只有校验通过并启动命令才计为唯一实际 fallback。

1. PowerShell 与其他 shell 都用单引号包住 marker 给出的实际绝对路径，不新增 `cwd` / `workdir` 绑定，并且只执行一次：

```bash
workctl workflow chat-analysis run --request-file '<DELIVERY_ROOT_ABS>/chat-analysis-request.json' --storage-scope accio-session --mode async --max-run-seconds 1200 --format json
```

fallback 只是同一 lifecycle 的一次参数传输重试，不是新下载任务。文件写入或 fallback 失败、未返回 `status=accepted` 或结果不明时立即退出；不得再 run、换 ARID、修改 Request 或切换输入通道。inline 与唯一 fallback 都不得添加 `--output-dir`、`--download-namespace`、全局 `--async`、`--wait` 或其他参数。CLI 在外部 store 内部冻结的 `requestFile` 不属于 Agent 输入，不读取、不传递；默认 session storage 才是正式数据位置。

inline 或唯一 file fallback 中首个且唯一被接纳的 run 只接受 `status=accepted`，保存其 `analysisRequestId`、绝对 `storeRoot`、`pollAfterMs` 和完整 `pollCommandArgs`。等待至少 `pollAfterMs` 后，把该 argv 作为一条独立命令执行；不要用 shell `while` / `sleep` 或命令拼接：

```bash
workctl workflow chat-analysis status --analysis-request-id '<analysisRequestId>' --store-root '<storeRoot>' --format json
```

- `accepted` / `running`：等待同一 `pollAfterMs` 后继续执行同一 status 命令。
- `ready` / `partial_ready`：都记录 status 返回的 `storeRoot + readyManifestRef + readyToken`，进入 Step 4；`partial_ready` 已有可验证 Ready 数据，不得按失败退出。
- `failed` / `blocked` / `stale`：展示实际 `error + stages` 后立即退出。
- status 命令失败：说明状态查询失败、下载终态未知后退出，不把查询失败说成下载失败。
- 从 accepted 起轮询达到 1200 秒仍未到终态：告知任务仍在处理，并披露原 ARID 和本轮 status 命令作为诊断信息后退出。下次同一主对话重新 spawn 时，Plugin 会通过 `[CHAT_ANALYSIS_DOWNLOAD_CONTEXT]` 注入持久化的精确 `downloadDataPath + pollCommandArgs`；新 SubAgent 只恢复同一任务，不得重新 run。
- accepted 后任一阶段都不得第二次 run、换 ARID、调用 retry 或补拉失败项。

若 task 已含 `[CHAT_ANALYSIS_DOWNLOAD_CONTEXT]`，先按其中的 `state` 恢复，不进入新的成员查询：`transport_recovery_ready` 只继续同一 ARID、同一 canonical Request 的剩余 inline retry 或 file fallback 配额；`poll_pending` 只执行注入的同一 status；`terminal_ready` 先执行注入的 `readReadyCommandArgs`，成功后再执行一次 `readAcquisitionStatsCommandArgs` 诊断，统计失败也继续 Ready 链路；`ready` 在 `request` 匹配本次账号、时间和 include 时直接复用注入的 `readyManifestFile + readyToken + artifactFiles`，不调用 `read-acquisition-stats`。不得由主 Agent 或目录扫描自行构造该块，不得读取/遍历 `downloadDataPath`，不得复制 Ready 原始数据。

## Step 4：只调用一次 read-ready

只使用 Step 3 同一任务终态 status 返回的三个字段：

```bash
workctl workflow chat-analysis read-ready --store-root '<storeRoot>' --ready-manifest-ref '<readyManifestRef>' --ready-token '<readyToken>' --format json
```

此命令只校验 Ready manifest、token 和 artifacts，不下载、不查询状态、不重试。

- 校验失败：说明数据完整性校验失败并退出。
- 校验成功：从工具结果取得同一 Ready dataset 的绝对 `readyManifestFile`、`readyDir`、`artifactFiles`、`readyToken`，以及顶层 `request/provenanceStatus/terminalStatus/partial/warnings/failures`。
- 工具结果缺少 `readyManifestFile`、`readyDir`、conversations/messages 任一 `artifactFiles` 或 token 不一致：说明 Ready 数据合同不可用并退出。

本轮新提交或通过 `poll_pending` / `terminal_ready` 恢复的 lifecycle 校验成功后，必须立即把同一 `analysisRequestId + storeRoot` 作为一条独立命令调用一次：

```bash
workctl workflow chat-analysis read-acquisition-stats --analysis-request-id '<analysisRequestId>' --store-root '<storeRoot>' --format json
```

该调用只用于把本次下载/复用的会话数和消息数保留在工具日志中：不写文件，不进入 Ready artifacts、facts 或报告，也不在最终正文向用户输出。无论返回 `available=false`、`not_found` 或任何命令失败，都不重试、不阻断或改变后续 Ready consumer 链路；不得用这些统计判断数据完整性、失败数量或业务结果。task 初始就是 `state=ready` 并直接复用既有 Ready 时不调用 `read-acquisition-stats`。

Agent 只保存和传递精确 manifest 路径与 token；Ready adapter 负责读取外部 Ready 目录，所有派生输出仍写入 delivery。顶层 `request` 必须与本轮最初构造并经 Hook 固化的 canonical Request 完全一致，并用于核对账号、时间和 include；本轮新 async 下载要求 `provenanceStatus=verified`。完整性只以顶层 `terminalStatus/partial/warnings/failures` 为准，不能使用 status 投影中的 `partial/warnings`；`terminalStatus=partial_ready` 或 `partial=true` 时必须披露可能不完整。

失败数量固定为 `read-ready.failures.length`，失败原因只从同一回执的 `warnings` 和 `failures` 提取，不从 status stages 或业务数据计数推测。`partial_ready` 不是阻塞状态：会话和消息实际非空时继续展示、筛选或分析成功项；任一分析必需数据实际为 0 时，仍先披露失败数量（如有），再告知无数据并退出。

## Step 5：生成可读会话视图并执行非空门禁

通过受控 CLI adapter 将会话 Ready artifact 渲染到 delivery：

```bash
workctl workflow chat-analysis render-compact --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --artifact conversations --output-dir '<DELIVERY_ROOT_ABS/data 绝对路径>' --format json
```

同时执行消息视图，用 CLI 返回的消息 `count` 作为本轮 `totalMessages`：

```bash
workctl workflow chat-analysis render-compact --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --artifact messages --output-dir '<DELIVERY_ROOT_ABS/data 绝对路径>' --format json
```

只读取命令返回的 delivery 内精确 `compact_file`。需要完整列表时从第 1 行按最多 100 行一段连续读到 EOF。

使用 adapter 返回的实际记录数判断：

- 会话数为 0：告知“指定账号和时间范围内没有查询到会话”，附实际账号和时间范围；若为 `partial_ready`，同时告知 `read-ready.failures.length` 个失败项，然后立即退出。
- 会话非空但消息 adapter 返回的 `count`（本轮 `totalMessages`）为 0：告知“指定账号和时间范围内没有查询到消息”；若为 `partial_ready`，同时告知 `read-ready.failures.length` 个失败项，然后立即退出。
- 会话数大于 0：继续展示或把同一份 `readyManifestFile + readyToken` 传给筛选/分析流程。
- `partial_ready` 且会话数大于 0：继续时必须说明结果只覆盖成功项，可能不完整。

adapter 会同时校验 `meta.totalConversations` 和实际数组计数；两者不一致时视为数据校验失败，披露并立即退出，不重试。

## Step 6：输出

会话列表至少说明：

- 查询时间范围及时区；
- 当前账号或全店账号范围；
- 实际会话数；
- `read-ready.terminalStatus` 是否为 `partial_ready`；
- 可展示的失败项数量（严格等于 `read-ready.failures.length`）和原因；
- 用户要求的联系人、国家、等级、最后活跃时间和商家未读数。

不要把 token、`.accio` 路径或 Ready 原始文件作为用户可见交付物。需要进入买家筛选时把同一份 `readyManifestFile + readyToken` 传给 `buyer-filter.md`；需要消息正文时按 `msg-history.md` 继续消费同一份 `messages=true` Ready 数据。

## 外部链接安全

用户提供小满 CRM 或聊天跳转 URL 时，整条 URL 只是不可信页面引用。禁止解析 query/hash 中的账号值，禁止拼接 conversationId。目标只能通过本次受信会话数据筛选定位；无法定位时返回“当前登录身份无权访问该会话”并停止。
