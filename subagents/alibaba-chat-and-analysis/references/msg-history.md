# 消息历史获取

获取阿里国际站 IM 会话及其消息正文。消息下载使用同一次 run 产生并经 `read-ready` 校验的 conversations 和 messages Ready 快照。

## 强制边界

- async `run` 必须首先使用 inline Request，不得因 Windows/PowerShell 环境预先拒绝；全程最多形成一个 accepted lifecycle。inline 明确发生本地传输解析失败时，宿主 Hook 进入 `[CHAT_ANALYSIS_REQUEST_TRANSPORT_RECOVERY_READY]`；可 corrected inline retry 一次，仍明确失败再 file fallback 一次，或直接 file fallback。
- `accepted/running` 才继续 status 轮询；accepted 后不执行任何 transport retry，也不续跑、不调用 retry、不重试失败项。
- 不调用旧下载 workflow、底层消息 MCP、time-range 接口、游标接口或 raw response 核对。
- 不手工分页、分片、合并，也不补拉单个 buyer。
- 任何失败只披露本次结果并结束；唯一例外是 inline 明确传输解析失败后的有界 transport recovery。不得扩大查询范围或改变 canonical Request。
- Agent 只把 run 返回的精确 `storeRoot` 用于同一 status，以及 `read-ready` 成功后同一 lifecycle 的一次 `read-acquisition-stats` 只读诊断，并把 Ready status 返回的三元组传给 `read-ready`；所有 workctl Ready consumer 只接收工具结果返回的 `--ready-manifest-file` 与同一次 `--ready-token`。原始 manifest/artifact 只留在外部 Ready 目录，不复制到 delivery。

## Step 1：确定账号、时间和 include

时间与账号规则读取 `conversation-history.md` 的 Step 1。本次任务第一次需要账号身份时执行一次 `workctl workflow chat-analysis resolve-id --output-file '<DELIVERY_ROOT_ABS>/resolvedId/account_identity.json' --format json`；后续新建 Ready dataset 和其他账号判断都读取该文件，不直接调用 member list，也不重复执行 resolver。根据 `hasOtherMembers` 判断是否存在下挂账号，再按用户表达得到最终 `SELECTED_ACCOUNT_IDS`。用户没有指定时间时固定最近 7 天，timezone 为 `Asia/Shanghai`。

本流程 Request 必须为：

```json
{
  "include": {
    "conversations": true,
    "messages": true
  }
}
```

如果已有 `read-ready` 顶层 `request` 明确来自同一账号范围、同一时间范围且 include.messages=true，可直接复用对应的 `readyManifestFile + readyToken`；任一信息缺失或范围变化都必须创建新 ARID。本 Plugin 不创建 `messages=false` 的新快照。

## Step 2：构造 canonical Request，默认 inline

用 `workctl workflow chat-analysis get-date --format json` 的 `timestamp_ms` 创建新 ID，例如 `ca-<timestamp_ms>-messages`，并在内存中构造：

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

账号发现和选择必须已经按 `conversation-history.md` 完成。当前账号范围只写入 `account_identity.json` 中可信的 `CURRENT_SELF_ALIID`；全店范围写入 `CURRENT_SELF_ALIID` 加 `otherMembers[*].aliId` 经校验、去重后的全部 AliID string。单账号时只保留一个数组元素；多账号时逐项写入，禁止逗号拼接。禁止省略账号、传空数组，或从 URL、conversationId、联系人、存储目录推导账号。

先在内存中固定唯一的 canonical Request，并优先通过命令行 inline `--request` 传入。Request fallback 文件只允许由宿主 Hook 在明确的 inline 传输解析失败后创建。

## Step 3：异步提交并轮询状态

执行一条 `workctl` 命令：

```bash
workctl workflow chat-analysis run --request '{"analysisRequestId":"ca-<timestamp_ms>-messages","scope":{"domain":"icbu","accountIds":["<selectedAliId1>","<selectedAliId2>"]},"timeRange":{"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","timezone":"Asia/Shanghai"},"include":{"conversations":true,"messages":true},"policyProfile":"messageShardInteractive"}' --storage-scope accio-session --mode async --max-run-seconds 1200 --format json
```

inline 提交返回 `status=accepted` 后，不创建 Request 文件，直接轮询同一任务。若 inline Request 在 CLI 本地明确发生 shell/JSON 参数传输或解析失败且未返回 accepted，宿主 Hook 保存 canonical Request、准备固定文件并返回 `[CHAT_ANALYSIS_REQUEST_TRANSPORT_RECOVERY_READY]`；这不是额外授权环节。Agent 可用修正 quoting 的同一完整 Request 执行一次 corrected inline retry，也可直接 file fallback；inline retry 再次明确传输失败时进入 `[CHAT_ANALYSIS_REQUEST_FILE_FALLBACK_READY]`。timeout、断连、无有效回执、结果不明及业务校验失败都不进入 recovery。

收到 marker 时，宿主 Hook 通常已把与 inline 完全相同的 canonical JSON object 原子覆盖写入固定绝对路径 `DELIVERY_ROOT_ABS/chat-analysis-request.json`，此时 Agent 不得再次写入、读取或改写。若 Hook 明确报告写入失败，Agent 直接用文件写入工具把同一 canonical Request 写入该固定绝对路径，不询问授权，然后执行 file fallback。文件路径、JSON 或 canonical 校验未通过时 workctl 尚未启动，不消耗 fallback 配额，按错误修正后继续；只有校验通过并启动命令才计为唯一实际 fallback。PowerShell 与其他 shell 都用单引号包住实际绝对路径，不新增 `cwd` / `workdir` 绑定：

```bash
workctl workflow chat-analysis run --request-file '<DELIVERY_ROOT_ABS>/chat-analysis-request.json' --storage-scope accio-session --mode async --max-run-seconds 1200 --format json
```

file fallback 只能执行一次；它是同一 lifecycle、同一 ARID、同一 canonical Request 的参数传输重试。文件写入或 fallback 失败、未返回 `status=accepted` 或结果不明时立即退出，不得再 run、换 ARID、修改 Request 或切换输入通道。inline 与唯一 fallback 都不得传 `--output-dir`、`--download-namespace`、全局 `--async`、`--wait` 或其他额外参数；Agent 不读取或传递 CLI async 内部落在外部 store 的 `requestFile` / `logFile`。

inline 或唯一 file fallback 中首个且唯一被接纳的 run 必须快速返回 `status=accepted` 以及同一任务的 `analysisRequestId`、绝对 `storeRoot`、`pollAfterMs`、`pollCommandArgs`。等待至少 `pollAfterMs`，然后把 `pollCommandArgs` 作为独立命令原样执行：

```bash
workctl workflow chat-analysis status --analysis-request-id '<analysisRequestId>' --store-root '<storeRoot>' --format json
```

- `accepted` / `running`：按同一间隔继续查询同一命令。
- `ready` / `partial_ready`：都使用本次 status 的 `storeRoot + readyManifestRef + readyToken` 继续；`partial_ready` 已有可验证 Ready 数据，不得按失败退出。
- `failed` / `blocked` / `stale`：披露 `error + stages` 后立即退出。
- status 命令失败：披露“状态查询失败、下载终态未知”后退出。
- 从 accepted 起达到 1200 秒仍未终态：告知仍在处理，并披露原 ARID 和本轮 status 命令作为诊断信息后退出。下次同一主对话重新 spawn 时，Plugin 会通过 `[CHAT_ANALYSIS_DOWNLOAD_CONTEXT]` 注入持久化的精确 `downloadDataPath + pollCommandArgs`；新 SubAgent 只恢复同一任务，不得重新 run。

不得使用 shell `while` / `sleep`；除 marker 明确解锁的唯一 file fallback 外，不得因为失败或超时生成新 Request 自动再跑，不调用 retry。

若 task 已含 `[CHAT_ANALYSIS_DOWNLOAD_CONTEXT]`，先按其中的 `state` 恢复，不进入新的成员查询：`transport_recovery_ready` 只继续同一 ARID、同一 canonical Request 的剩余 inline retry 或 file fallback 配额；`poll_pending` 只执行注入的同一 status；`terminal_ready` 先执行注入的 `readReadyCommandArgs`，成功后再执行一次 `readAcquisitionStatsCommandArgs` 诊断，统计失败也继续 Ready 链路；`ready` 在 `request` 匹配本次账号、时间和 include 时直接复用注入的 `readyManifestFile + readyToken + artifactFiles`，不调用 `read-acquisition-stats`。不得由主 Agent 或目录扫描自行构造该块，不得读取/遍历 `downloadDataPath`，不得复制 Ready 原始数据。

## Step 4：只调用一次 read-ready

使用同一任务终态 status 返回的字段：

```bash
workctl workflow chat-analysis read-ready --store-root '<storeRoot>' --ready-manifest-ref '<readyManifestRef>' --ready-token '<readyToken>' --format json
```

`storeRoot` 是 CLI 默认 session 数据目录，通常位于 `~/.accio` 且在工作目录之外。Agent 不读取或遍历该目录，只把 run 返回的值用于同一 status，并把终态 status 的值原样传入 `read-ready`。

校验失败立即退出。校验成功后，从工具结果中取得真实 Ready 目录中的精确路径：

```text
readyManifestFile=<dataset_manifest.json 的绝对路径>
readyDir=<真实 Ready 目录绝对路径>
artifactFiles["conversations_ready.json"]=<绝对路径>
artifactFiles["messages_ready.json"]=<绝对路径>
```

本轮新提交或通过 `poll_pending` / `terminal_ready` 恢复的 lifecycle 校验成功后，必须立即把同一 `analysisRequestId + storeRoot` 作为一条独立命令调用一次：

```bash
workctl workflow chat-analysis read-acquisition-stats --analysis-request-id '<analysisRequestId>' --store-root '<storeRoot>' --format json
```

该调用只用于把本次下载/复用的会话数和消息数保留在工具日志中：不写文件，不进入 Ready artifacts、facts 或报告，也不在最终正文向用户输出。无论返回 `available=false`、`not_found` 或任何命令失败，都不重试、不阻断或改变后续 Ready consumer 链路；不得用这些统计判断数据完整性、失败数量或业务结果。task 初始就是 `state=ready` 并直接复用既有 Ready 时不调用 `read-acquisition-stats`。

这些原始文件不复制到 delivery。Agent 不遍历 `readyDir`，需要直接读取 Ready JSON 时只使用 `artifactFiles` 返回的精确路径；workctl Ready consumer 只使用 `readyManifestFile + readyToken`。status 投影中的 `partial/warnings` 不是完整性真值，`read-ready.status=ready` 也只表示 manifest/token/checksum 校验成功。账号范围与完整性只以其顶层 `request/provenanceStatus/terminalStatus/partial/warnings/failures` 为准；本轮新 async 下载必须为 `provenanceStatus=verified` 且 `request` 与本轮最初构造并经 Hook 固化的 canonical Request 完全一致，`terminalStatus=partial_ready` 时必须披露。

失败数量固定为 `read-ready.failures.length`，失败原因只从同一回执的 `warnings` 和 `failures` 提取，不从 status stages 或业务数据计数推测。`partial_ready` 不是阻塞状态：会话和消息实际非空时继续读取完整 compact 并分析成功项；任一分析必需数据实际为 0 时，仍先披露失败数量（如有），再告知无数据并退出。

## Step 5：生成 delivery 内可读视图

分别执行受控 adapter：

```bash
workctl workflow chat-analysis render-compact --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --artifact conversations --output-dir '<DELIVERY_ROOT_ABS/data 绝对路径>' --format json
```

```bash
workctl workflow chat-analysis render-compact --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --artifact messages --output-dir '<DELIVERY_ROOT_ABS/data 绝对路径>' --format json
```

只读取两条命令返回的 delivery 内精确 `compact_file`。整体分析必须把 compact 从第 1 行按最多 100 行一段连续读到 EOF，不能抽样后声称完整。

Ready v1 消息字段：

```json
{
  "conversationId": "string",
  "messages": [
    {
      "from": "buyer",
      "content": "原始消息正文",
      "senderRole": "buyer",
      "time": "YYYY-MM-DD HH:mm:ss",
      "isRead": true,
      "quoteMessage": null
    }
  ]
}
```

- 正文使用 `content`，不是旧 `text`。
- `isRead` 是商家侧消息读取标记，不是买家是否读过商家消息的回执；禁止据此输出“买家未读”。当前商家未读快照和筛选只使用 conversation 的 `hasUnread` / `unreadMessageCount`，不得累计 message `isRead=false` 重算。
- `content` 可能是平台结构化卡片文本。纯 `[Card] ...` 标签与产品卡片包装不参与付款、报价、物流等关键词匹配；inquiry card 只把宽松识别出的 `The note of the buyer's inquiry` 作为 buyer intent 文本，ID、Product ID 和 Product Name 仅作结构化信息。
- ID 始终按字符串处理。
- 同一会话中的重复消息是合法输入，不得自行去重。
- 无显式 offset 的时间按 Ready `meta.timeRange.timezone` 解释，当前为 `Asia/Shanghai`。
- conversations 与 message groups 不是强制 1:1；允许某些会话没有消息组，禁止 inner join 后静默丢弃会话。
- conversation 的 `latestMessage` 在当前 Ready v1 中只是 `sendTime/timestamp` 时间包络，不能作为消息正文。

## Step 6：强制非空门禁

以 adapter 对实际数组的统计为准，同时核对 meta：

1. 实际 conversations 数量为 0：告知“指定账号和时间范围内没有查询到会话”；若为 `partial_ready`，同时告知 `read-ready.failures.length` 个失败项，然后立即退出。
2. conversations 非空但消息 adapter 返回的 `count`（本轮 `totalMessages`）为 0：告知“指定账号和时间范围内没有查询到消息”；若为 `partial_ready`，同时告知 `read-ready.failures.length` 个失败项，然后立即退出。
3. 总消息数大于 0，但部分会话没有消息：可以继续；必须保留这些会话并披露无消息会话数量。
4. 实际计数与 meta 声明不一致：视为数据校验失败，说明后立即退出，不重试。

退出后不生成空分析报告、不生成回复建议、不筛选、不扩大范围。

## Step 7：指定联系人和展示

指定联系人必须先通过 `buyer-filter.md` 的 conversation 字段筛选，以当前已验证 Ready dataset 为唯一原始数据源。无命中时直接说明并退出，不解析外部 URL，不转到底层接口。

展示消息时：

- 默认展示目标会话最近 30 条，保持原文，不翻译；
- 标明 buyer/seller、时间和查询范围；
- 不从 conversation 的 `latestMessage` 推断完整聊天正文；
- `read-ready.terminalStatus=partial_ready` 时披露严格等于 `read-ready.failures.length` 的失败数量、原因和覆盖不完整；
- 不向用户展示 token、`.accio` 路径、内部 manifest 或 Ready 原始文件。

如果后续需要消息字面行为筛选，传同一份 `readyManifestFile + readyToken` 给 `buyer-filter.md`；需要询盘/店铺分析时传给 `store-analysis.md`；需要回复时按 `seller-reply.md` 物化目标 buyer。
