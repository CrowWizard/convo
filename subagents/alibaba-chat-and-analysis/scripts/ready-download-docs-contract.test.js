'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const CHAT_ANALYSIS_DIR = path.resolve(__dirname, '..')
const PLUGIN_DIR = path.resolve(CHAT_ANALYSIS_DIR, '..', '..')
const CGS_PROMPT = path.join(PLUGIN_DIR, 'prompt', 'cgs_prompt.md')

const DOCUMENTS = [
  path.join(CHAT_ANALYSIS_DIR, 'prompt.md'),
  path.join(CHAT_ANALYSIS_DIR, 'references', 'conversation-history.md'),
  path.join(CHAT_ANALYSIS_DIR, 'references', 'msg-history.md'),
  path.join(CHAT_ANALYSIS_DIR, 'references', 'buyer-filter.md'),
  path.join(CHAT_ANALYSIS_DIR, 'references', 'store-analysis.md'),
  path.join(CHAT_ANALYSIS_DIR, 'references', 'seller-reply', 'seller-reply.md'),
  path.join(
    CHAT_ANALYSIS_DIR,
    'references',
    'seller-reception-sop-builder',
    'input-sources-and-extraction.md',
  ),
]
if (fs.existsSync(CGS_PROMPT)) DOCUMENTS.push(CGS_PROMPT)

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8')
}

test('chat analysis standard flow contains no legacy, accepted resubmission, or retry command', () => {
  const forbidden = [
    'workflow chat-analysis fetch-conversations',
    'workflow chat-analysis fetch-messages',
    'icbu tm list-conversation-msg',
    'workflow chat-analysis retry',
    '--background',
    '--all-pending',
    '--mode blocking',
  ]

  for (const filePath of DOCUMENTS) {
    const content = read(filePath)
    for (const token of forbidden) {
      assert.equal(
        content.includes(token),
        false,
        `${path.relative(PLUGIN_DIR, filePath)} must not contain ${token}`,
      )
    }
  }
})

test('chat analysis docs contain no delivery Ready-context contract', () => {
  const forbidden = [
    '--ready-context-file',
    'chat_analysis_ready_context_v1',
    '.runtime/chat-analysis/datasets',
    'readyContextFile',
    'dataset context',
  ]
  for (const filePath of DOCUMENTS) {
    const content = read(filePath)
    for (const token of forbidden) {
      assert.equal(
        content.toLowerCase().includes(token.toLowerCase()),
        false,
        `${path.relative(PLUGIN_DIR, filePath)} must not contain ${token}`,
      )
    }
  }
})

test('chat analysis async runtime and polling budgets are 1200 seconds', () => {
  const runtimeDocuments = [
    path.join(CHAT_ANALYSIS_DIR, 'prompt.md'),
    path.join(CHAT_ANALYSIS_DIR, 'references', 'conversation-history.md'),
    path.join(CHAT_ANALYSIS_DIR, 'references', 'msg-history.md'),
  ]
  if (fs.existsSync(CGS_PROMPT)) runtimeDocuments.push(CGS_PROMPT)

  for (const filePath of runtimeDocuments) {
    const content = read(filePath)
    assert.match(content, /--max-run-seconds 1200/)
    assert.doesNotMatch(content, /--max-run-seconds 600/)
  }

  for (const filePath of runtimeDocuments.slice(1, 3)) {
    assert.match(read(filePath), /达到 1200 秒仍未/)
  }
})

test('SubAgent restart resumes the persisted download context instead of submitting again', () => {
  const prompt = read(path.join(CHAT_ANALYSIS_DIR, 'prompt.md'))
  const conversation = read(path.join(
    CHAT_ANALYSIS_DIR,
    'references',
    'conversation-history.md',
  ))
  const messages = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'msg-history.md'))

  for (const content of [prompt, conversation, messages]) {
    assert.match(content, /\[CHAT_ANALYSIS_DOWNLOAD_CONTEXT\]/)
    assert.match(content, /downloadDataPath/)
    assert.match(content, /poll_pending/)
    assert.match(content, /terminal_ready/)
    assert.match(content, /readyManifestFile/)
    assert.match(content, /artifactFiles/)
    assert.match(content, /不得重新 run|禁止再次 run/)
    assert.match(content, /不得读取|不读取|禁止遍历/)
  }
  if (fs.existsSync(CGS_PROMPT)) {
    const cgsPrompt = read(CGS_PROMPT)
    assert.match(cgsPrompt, /重新 `sessions_spawn` 同一 `alibaba-chat-and-analysis`/)
    assert.match(cgsPrompt, /注入 `\[CHAT_ANALYSIS_DOWNLOAD_CONTEXT\]`/)
    assert.match(cgsPrompt, /downloadDataPath\/storeRoot/)
    assert.match(cgsPrompt, /不要显式传上一轮 CA 的目录、`storeRoot`、`readyDir`/)
  }
})

test('download references require inline-first async submission, one guarded file fallback, status polling, one read-ready, log-only acquisition stats, and direct Ready-file consumers', () => {
  const conversation = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'conversation-history.md'))
  const messages = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'msg-history.md'))
  const prompt = read(path.join(CHAT_ANALYSIS_DIR, 'prompt.md'))
  const inlineRun =
    'workctl workflow chat-analysis run --request ' +
    `'{"analysisRequestId":"ca-<timestamp_ms>-messages","scope":{"domain":"icbu",` +
    '"accountIds":["<selectedAliId1>","<selectedAliId2>"]},"timeRange":' +
    '{"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","timezone":"Asia/Shanghai"},' +
    '"include":{"conversations":true,"messages":true},' +
    `"policyProfile":"messageShardInteractive"}' --storage-scope accio-session ` +
    '--mode async --max-run-seconds 1200 --format json'
  const fileFallbackRun =
    "workctl workflow chat-analysis run --request-file " +
    "'<DELIVERY_ROOT_ABS>/chat-analysis-request.json' " +
    '--storage-scope accio-session --mode async --max-run-seconds 1200 --format json'
  const acquisitionStatsRead =
    "workctl workflow chat-analysis read-acquisition-stats --analysis-request-id " +
    "'<analysisRequestId>' --store-root '<storeRoot>' --format json"

  for (const content of [conversation, messages, prompt]) {
    assert.equal(content.split('\n').filter((line) => line === inlineRun).length, 1)
    assert.equal(content.split('\n').filter((line) => line === fileFallbackRun).length, 1)
    assert.ok(content.indexOf(inlineRun) < content.indexOf(fileFallbackRun))
    assert.match(
      content,
      /workflow chat-analysis resolve-id --output-file '<DELIVERY_ROOT_ABS>\/resolvedId\/account_identity\.json' --format json/,
    )
    assert.doesNotMatch(content, /^workctl icbu member list --format json$/m)
    assert.doesNotMatch(content, /resolve-(?:self|admin)-aliid/)
    assert.match(
      content,
      /workflow chat-analysis status --analysis-request-id '<analysisRequestId>' --store-root '<storeRoot>' --format json/,
    )
    assert.match(content, /workflow chat-analysis read-ready/)
    assert.equal(
      content.split('\n').filter((line) => line === acquisitionStatsRead).length,
      1,
    )
    assert.ok(
      content.indexOf('workctl workflow chat-analysis read-ready') <
        content.indexOf(acquisitionStatsRead),
    )
    assert.match(content, /只用于[^。\n]*工具日志/)
    assert.match(content, /不重试、不阻断或改变[^。\n]*Ready consumer 链路/)
    assert.match(content, /不在最终正文向用户输出/)
    assert.match(content, /`state=ready`[^\n。]*不调用 `read-acquisition-stats`/)
    assert.match(content, /pollAfterMs/)
    assert.match(content, /pollCommandArgs/)
    assert.match(content, /accepted/)
    assert.match(content, /running/)
    assert.match(content, /failed/)
    assert.match(content, /readyManifestFile/)
    assert.match(content, /readyDir/)
    assert.match(content, /artifactFiles/)
    assert.match(content, /render-compact --ready-manifest-file/)
    assert.match(content, /--ready-token/)
    assert.match(content, /\[CHAT_ANALYSIS_REQUEST_TRANSPORT_RECOVERY_READY\]/)
    assert.match(content, /经 Hook 固化的 canonical Request 完全一致/)
    assert.doesNotMatch(content, /--mode blocking/)
    assert.doesNotMatch(content, /workflow chat-analysis retry/)
    assert.doesNotMatch(content, /"accountIds"\s*:\s*\[\s*\]/)
    assert.doesNotMatch(content, /"messages"\s*:\s*false/)
    assert.doesNotMatch(content, /--ready-context-file/)
    assert.doesNotMatch(content, /chat_analysis_ready_context_v1/)
    assert.doesNotMatch(content, /\.runtime\/chat-analysis\/datasets/)
  }
  assert.match(messages, /"messages": true/)
  assert.match(prompt, /指定账号和时间范围内没有查询到会话/)
  assert.match(prompt, /指定账号和时间范围内没有查询到消息/)
  assert.match(prompt, /provenance/)
  assert.match(prompt, /provenanceStatus=verified/)
  assert.match(prompt, /账号范围和完整性只使用 `read-ready`/)
})

test('partial Ready is consumed without blocking, reports exact failures, and exits only on empty analysis data', () => {
  const prompt = read(path.join(CHAT_ANALYSIS_DIR, 'prompt.md'))
  const conversation = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'conversation-history.md'))
  const messages = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'msg-history.md'))
  const storeAnalysis = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'store-analysis.md'))
  const buyerFilter = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'buyer-filter.md'))
  const sellerReply = read(
    path.join(CHAT_ANALYSIS_DIR, 'references', 'seller-reply', 'seller-reply.md'),
  )

  for (const content of [prompt, conversation, messages]) {
    assert.match(content, /`ready` \/ `partial_ready`/)
    assert.match(content, /workflow chat-analysis read-ready/)
    assert.doesNotMatch(content, /只有终态 `ready` 才允许/)
  }
  for (const content of [prompt, conversation, messages, storeAnalysis]) {
    assert.match(content, /失败数量固定为 `read-ready\.failures\.length`/)
    assert.match(content, /`partial_ready` 不是阻塞状态/)
    assert.match(
      content,
      /任一分析必需数据实际为 0 时，仍先披露失败数量（如有），再告知[^。\n]*无数据|任一分析必需数据实际为 0 时，仍先披露失败数量（如有），再告知没有可用于分析的数据/,
    )
  }
  for (const content of [buyerFilter, sellerReply]) {
    assert.match(content, /失败数量固定为 `read-ready\.failures\.length`/)
  }
})

test('transport recovery is inline-first, bounded, same-request, and delivery-root confined', () => {
  const files = [
    path.join(CHAT_ANALYSIS_DIR, 'references', 'conversation-history.md'),
    path.join(CHAT_ANALYSIS_DIR, 'references', 'msg-history.md'),
    path.join(CHAT_ANALYSIS_DIR, 'prompt.md'),
  ]
  if (fs.existsSync(CGS_PROMPT)) files.push(CGS_PROMPT)

  for (const filePath of files) {
    const content = read(filePath)
    assert.match(content, /(?:默认|必须首先)[^\n。]*(?:优先|inline)/)
    assert.match(content, /\[CHAT_ANALYSIS_REQUEST_TRANSPORT_RECOVERY_READY\]/)
    assert.match(content, /不是额外授权环节/)
    assert.match(content, /DELIVERY_ROOT_ABS\/chat-analysis-request\.json/)
    assert.match(content, /宿主 Hook[^\n。]*(?:准备|保存|写入|覆盖)/)
    assert.match(content, /Hook[^\n。]*写入失败[^\n。]*文件写入工具/)
    assert.match(content, /canonical (?:Request|JSON)/)
    assert.match(content, /同一 (?:ARID|`analysisRequestId`)/)
    assert.match(content, /corrected inline retry|修正[^\n。]*inline/)
    assert.match(content, /最多形成一个 accepted/)
    assert.match(content, /不消耗[^\n。]*fallback 配额/)
    assert.match(
      content,
      /fallback[^\n。]*一次|(?:至多|只能|唯一)?[^\n。]*一次[^\n。]*fallback|才允许[^\n。]*fallback[^\n。]*一次/,
    )
    assert.match(content, /未.*accepted|没有.*accepted|未返回 `?status=accepted`?/)
    assert.match(content, /timeout[^\n。]*(?:不允许|不得|不进入) (?:fallback|recovery)/)
    assert.match(content, /结果不明[^\n。]*(?:不允许|不得|不进入) (?:fallback|recovery)/)
    assert.match(
      content,
      /业务(?:校验)?失败[^\n。]*(?:不允许|不得|不进入) (?:fallback|recovery)|账号[^\n。]*业务校验失败[^\n。]*(?:不允许|不进入) (?:fallback|recovery)/,
    )
    assert.match(content, /(?:禁止|不得)[^\n。]*(?:提前|再次)?(?:写入|改写)/)
  }

  const dependentDocs = [
    path.join(CHAT_ANALYSIS_DIR, 'references', 'seller-reply', 'seller-reply.md'),
    path.join(
      CHAT_ANALYSIS_DIR,
      'references',
      'seller-reception-sop-builder',
      'input-sources-and-extraction.md',
    ),
  ]
  for (const filePath of dependentDocs) {
    const content = read(filePath)
    assert.match(content, /最多形成一个 accepted async lifecycle/)
    assert.match(content, /同 ARID、同 canonical Request/)
    assert.match(content, /固定文件 fallback 一次/)
  }
})

test('new downloads resolve one identity file before submitting the inline-first run', () => {
  const files = [
    path.join(CHAT_ANALYSIS_DIR, 'references', 'conversation-history.md'),
    path.join(CHAT_ANALYSIS_DIR, 'references', 'msg-history.md'),
    path.join(CHAT_ANALYSIS_DIR, 'prompt.md'),
  ]
  if (fs.existsSync(CGS_PROMPT)) files.push(CGS_PROMPT)

  for (const filePath of files) {
    const content = read(filePath)
    const resolveIDIndex = content.indexOf('workflow chat-analysis resolve-id')
    const identityFileIndex = content.indexOf('resolvedId/account_identity.json', resolveIDIndex)
    const runIndex = content.indexOf('workflow chat-analysis run', identityFileIndex + 1)
    assert.ok(
      resolveIDIndex >= 0,
      `${path.relative(PLUGIN_DIR, filePath)} must resolve account identity`,
    )
    assert.ok(
      identityFileIndex > resolveIDIndex,
      `${path.relative(PLUGIN_DIR, filePath)} must use the fixed identity file`,
    )
    assert.ok(
      runIndex > identityFileIndex,
      `${path.relative(PLUGIN_DIR, filePath)} must select accounts before run`,
    )
  }
})

test('member count and explicit user scope determine exact selected accountIds', () => {
  const conversation = read(path.join(
    CHAT_ANALYSIS_DIR,
    'references',
    'conversation-history.md',
  ))
  const prompt = read(path.join(CHAT_ANALYSIS_DIR, 'prompt.md'))

  assert.match(conversation, /`hasOtherMembers=false`：直接选择 `CURRENT_SELF_ALIID`，不询问/)
  assert.match(conversation, /用户已明确说“我的买家”“当前账号”：只选择 `CURRENT_SELF_ALIID`/)
  assert.match(conversation, /用户已明确说“店铺所有账号”“全部子账号”“整个店”：选择全部 `MEMBER_ALI_IDS`/)
  assert.match(conversation, /使用 `ask_user` 在“当前账号”和“全店所有账号”之间询问一次/)
  assert.match(conversation, /"mode": "chat"/)
  assert.match(conversation, /"quickReplies": \["当前账号", "全店所有账号"\]/)
  assert.match(conversation, /`CURRENT_SELF_ALIID` 加 `otherMembers\[\*\]\.aliId` 去重后得到本轮受信的 `MEMBER_ALI_IDS`/)
  assert.match(conversation, /不得经过 JavaScript Number、浮点运算或科学计数法转换/)
  assert.match(conversation, /`SELECTED_ACCOUNT_IDS` 必须是包含 1–200 个唯一 AliID string/)
  assert.match(conversation, /选择全店但成员超过 200 个时.*退出.*不静默截断/)
  assert.match(conversation, /单账号时数组只保留一个元素/)
  assert.match(conversation, /不得把逗号拼接列表作为一个元素/)
  assert.match(prompt, /`MEMBER_ALI_IDS` 只能从本轮 `account_identity\.json` 的 `CURRENT_SELF_ALIID` 和 `otherMembers\[\*\]\.aliId` 提取/)
  assert.match(prompt, /全店只写入本轮 `MEMBER_ALI_IDS` 的全部成员/)
  assert.match(prompt, /`scope\.accountIds` 必须显式包含最终选择的 1–200 个唯一/)
})

test('docs use the resolved identity file and flattened read-ready field contracts', () => {
  for (const filePath of DOCUMENTS) {
    const content = read(filePath)
    assert.doesNotMatch(content, /data\.selfAliId/)
    assert.doesNotMatch(content, /data\.adminAliId/)
    assert.doesNotMatch(content, /resolve-self-aliid|resolve-admin-aliid/)
    assert.doesNotMatch(content, /provenance\.(?:request|terminalStatus|partial|warnings|failures)/)
  }
  const prompt = read(path.join(CHAT_ANALYSIS_DIR, 'prompt.md'))
  assert.match(prompt, /`CURRENT_SELF_ALIID`、`CURRENT_NAME` 和 `CURRENT_ADMIN` 只能取自本轮/)
  assert.match(
    prompt,
    /顶层返回的 `request`、`provenanceStatus`、`terminalStatus`、`partial`、`warnings` 和 `failures`/,
  )
})

test('every documented workctl Ready consumer passes one manifest file and token', () => {
  const readyActions = [
    'render-compact',
    'filter-conversations',
    'filter-messages',
    'finalize-filter-buyers',
  ]
  for (const filePath of DOCUMENTS) {
    const lines = read(filePath).split('\n')
    for (const line of lines) {
      if (!line.includes('workctl workflow chat-analysis')) continue
      if (!readyActions.some((action) => line.includes(` ${action}`))) continue
      assert.match(
        line,
        /--ready-manifest-file\s+'<readyManifestFile>'/,
        `${path.relative(PLUGIN_DIR, filePath)} must pass --ready-manifest-file`,
      )
      assert.match(
        line,
        /--ready-token\s+'<readyToken>'/,
        `${path.relative(PLUGIN_DIR, filePath)} must pass --ready-token`,
      )
    }
  }
})

test('render-compact materializes the fixed delivery data directory before use', () => {
  const prompt = read(path.join(CHAT_ANALYSIS_DIR, 'prompt.md'))
  const prepareIndex = prompt.indexOf('`DELIVERY_ROOT_ABS/data/.keep`')
  const renderIndex = prompt.indexOf('workctl workflow chat-analysis render-compact')

  assert.notEqual(prepareIndex, -1)
  assert.notEqual(renderIndex, -1)
  assert.ok(prepareIndex < renderIndex)
  assert.match(prompt, /必须使用 Write 工具/)
  assert.match(prompt, /由 Write 工具自动创建缺失的父目录/)
  assert.match(prompt, /文件写入失败时立即停止，不得执行 `render-compact`/)
  assert.match(prompt, /禁止从 cwd 推断/)
  assert.match(prompt, /禁止[^。]*`\/tmp`/)

  const renderLines = prompt
    .split('\n')
    .filter((line) => line.includes('workctl workflow chat-analysis render-compact'))
  assert.equal(renderLines.length, 2)
  for (const line of renderLines) {
    assert.match(line, /--output-dir '<DELIVERY_ROOT_ABS\/data 绝对路径>'/)
  }
})

test('store analysis facts CLI accepts only the verified Ready manifest contract', () => {
  const factsScript = read(
    path.join(CHAT_ANALYSIS_DIR, 'scripts', 'store-analysis-facts.js'),
  )
  assert.match(factsScript, /\['--ready-manifest-file', 'readyManifestFile'\]/)
  assert.match(factsScript, /\['--ready-token', 'readyToken'\]/)
  assert.match(factsScript, /\['--format', 'format'\]/)
  assert.doesNotMatch(factsScript, /\['--conversation-file'/)
  assert.doesNotMatch(factsScript, /\['--message-file'/)
})

test('all downstream analysis flows consume the verified manifest file and token', () => {
  const files = [
    path.join(CHAT_ANALYSIS_DIR, 'references', 'buyer-filter.md'),
    path.join(CHAT_ANALYSIS_DIR, 'references', 'store-analysis.md'),
    path.join(CHAT_ANALYSIS_DIR, 'references', 'seller-reply', 'seller-reply.md'),
  ]
  for (const filePath of files) {
    const content = read(filePath)
    assert.match(content, /--ready-manifest-file/)
    assert.match(content, /--ready-token/)
    assert.match(content, /DELIVERY_ROOT_ABS/)
    assert.doesNotMatch(content, /--ready-context-file/)
    assert.doesNotMatch(content, /dataset context/i)
  }

  const storeAnalysis = read(files[1])
  assert.match(
    storeAnalysis,
    /store-analysis-facts\.js --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --output-dir[^\n]* --format json/,
  )
  assert.doesNotMatch(storeAnalysis, /--delivery-root/)
})

test('filter-conversations uses direct canonical flags without a parameter file', () => {
  const prompt = read(path.join(CHAT_ANALYSIS_DIR, 'prompt.md'))
  const buyerFilter = read(path.join(
    CHAT_ANALYSIS_DIR,
    'references',
    'buyer-filter.md',
  ))
  const conversationCommands = buyerFilter
    .split('\n')
    .filter((line) => line.startsWith(
      'workctl workflow chat-analysis filter-conversations ',
    ))
  const messageCommands = buyerFilter
    .split('\n')
    .filter((line) => line.startsWith(
      'workctl workflow chat-analysis filter-messages ',
    ))

  for (const filePath of DOCUMENTS) {
    const content = read(filePath)
    assert.doesNotMatch(
      content,
      /filter-conversations\.json/,
      `${path.relative(PLUGIN_DIR, filePath)} must not create a conversation filter parameter file`,
    )
    for (const line of content.split('\n')) {
      if (!line.includes('workflow chat-analysis filter-conversations')) continue
      assert.doesNotMatch(
        line,
        /--(?:json|params)-file/,
        `${path.relative(PLUGIN_DIR, filePath)} must pass conversation filters directly`,
      )
    }
  }

  assert.equal(conversationCommands.length, 1)
  assert.doesNotMatch(conversationCommands[0], /--(?:json|params)-file/)
  assert.match(conversationCommands[0], /--ready-manifest-file '<readyManifestFile>'/)
  assert.match(conversationCommands[0], /--ready-token '<readyToken>'/)
  assert.match(conversationCommands[0], /--output-dir/)
  assert.match(conversationCommands[0], /--filter-id/)
  assert.match(conversationCommands[0], /--filter-description/)
  assert.match(conversationCommands[0], /--new-inquiry-within-days 7/)

  assert.match(
    prompt,
    /`filter-conversations` 的全部业务参数直接使用 `buyer-filter\.md` 列出的 canonical CLI flags/,
  )
  assert.match(
    buyerFilter,
    /filter-conversations --ready-manifest-file '<readyManifestFile>' --ready-token '<readyToken>' --output-dir '<DELIVERY_ROOT_ABS\/sessions 的绝对路径>' --filter-id '<8位filter_id>' --filter-description '最近 7 天新询盘且国家为 US' --new-inquiry-within-days 7 --country 'US' --format json/,
  )
  assert.match(buyerFilter, /每个 tag 分别传一次 `--tag '<tag>'`/)
  assert.match(buyerFilter, /不得传虚假的 `false` 默认值/)

  assert.match(prompt, /filter-messages\.json/)
  assert.match(buyerFilter, /filter-messages\.json/)
  assert.equal(messageCommands.length, 2)
  for (const line of messageCommands) {
    assert.match(line, /--json-file '<参数文件绝对路径>'/)
    assert.doesNotMatch(line, /--params-file/)
  }
})

test('buyer filtering binds filter IDs to the final conversation receipt', () => {
  const buyerFilter = read(path.join(
    CHAT_ANALYSIS_DIR,
    'references',
    'buyer-filter.md',
  ))

  assert.match(
    buyerFilter,
    /仅当存在 conversation 字段条件、即将执行\s*`filter-conversations` 时调用/,
  )
  assert.match(
    buyerFilter,
    /无 conversation 前置条件、直接执行 `filter-messages` 时，\s*不调用 `generate-filter-id`/,
  )
  assert.match(
    buyerFilter,
    /`--conversation-file` 和\s*`--filter-id` 必须原样取自生成最终 conversation 文件的\s*同一次成功筛选回执/,
  )
})

test('the docs keep raw Ready files external and only controlled runtime or derived outputs in delivery', () => {
  const prompt = read(path.join(CHAT_ANALYSIS_DIR, 'prompt.md'))
  const conversation = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'conversation-history.md'))
  const messages = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'msg-history.md'))

  for (const content of [prompt, conversation, messages]) {
    assert.match(content, /storeRoot/)
    assert.match(content, /工作目录之外/)
    assert.match(content, /readyManifestFile/)
    assert.match(content, /readyDir/)
    assert.match(content, /artifactFiles/)
    assert.match(content, /不复制到 delivery|绝不复制到 delivery/)
    assert.match(content, /DELIVERY_ROOT_ABS/)
    assert.doesNotMatch(content, /\.runtime\/chat-analysis\/datasets/)
    assert.doesNotMatch(content, /chat_analysis_ready_context_v1/)
    assert.doesNotMatch(content, /--ready-context-file/)
    assert.doesNotMatch(content, /cwd\/workdir.*精确设置|cwd.*必须精确设置/)
  }
  assert.match(prompt, /filter-conversations/)
  assert.match(prompt, /filter-messages/)
  assert.match(prompt, /finalize-filter-buyers/)
  assert.match(prompt, /所有输出参数都传入 `DELIVERY_ROOT_ABS` 下的绝对路径/)
  assert.match(prompt, /Ready 原始数据只保存在 CLI 默认 session 数据目录/)
  assert.doesNotMatch(prompt, /`DELIVERY_ROOT_ABS\/download\/`/)
})

test('the Agent uses CLI message counts for the zero-message decision', () => {
  const conversation = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'conversation-history.md'))
  const messages = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'msg-history.md'))
  const buyerFilter = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'buyer-filter.md'))

  for (const content of [conversation, messages, buyerFilter]) {
    assert.match(content, /count.*totalMessages/)
    assert.match(content, /没有查询到消息/)
  }
})

test('Ready v1 buyer filtering uses canonical fields and message content', () => {
  const buyerFilter = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'buyer-filter.md'))
  const messages = read(path.join(CHAT_ANALYSIS_DIR, 'references', 'msg-history.md'))

  assert.match(buyerFilter, /只按 Ready `contactName`/)
  assert.match(buyerFilter, /Ready `country`/)
  assert.match(buyerFilter, /`seller-ali-id`/)
  assert.doesNotMatch(buyerFilter, /\|[^|\n]*`seller-name`[^|\n]*\|/)
  assert.doesNotMatch(buyerFilter, /\|[^|\n]*`seller-login-id`[^|\n]*\|/)
  assert.match(buyerFilter, /当前 Ready 数据不支持该筛选字段/)
  assert.match(buyerFilter, /`contactLevel=""`、`tags=\[\]`.*合法空值/)
  assert.match(buyerFilter, /`conversationModifyTime`/)
  assert.match(buyerFilter, /`latestMessage`.*`sendTime\/timestamp`/)
  assert.match(buyerFilter, /同时存在且不同.*使用 `content`/)
  assert.match(buyerFilter, /不得 inner join/)
  assert.match(buyerFilter, /相同 `contactAliId`.*同一 buyer/)
  assert.match(buyerFilter, /`contactName` 相同.*`contactAliId` 不同.*分别物化/)

  assert.match(messages, /正文使用 `content`/)
  assert.match(messages, /latestMessage.*sendTime\/timestamp/)
  assert.match(messages, /conversations 与 message groups 不是强制 1:1/)
})

test('seller reply reuses the source messages Ready identity and fails closed without messages', () => {
  const sellerReply = read(
    path.join(CHAT_ANALYSIS_DIR, 'references', 'seller-reply', 'seller-reply.md'),
  )

  assert.match(
    sellerReply,
    /buyer 快照缺少消息，必须复用同一来源的 `readyManifestFile \+ readyToken` 重新定位、物化/,
  )
  assert.match(
    sellerReply,
    /来源 Ready identity 缺失或 `read-ready` 顶层 `request` 的账号\/时间范围不匹配时，才按 `msg-history\.md` 的标准单次 async 提交与同任务 status 轮询流程/,
  )
  assert.match(
    sellerReply,
    /聊天数据硬门禁[\s\S]*实际会话数或消息数为 0 时同样只告知无数据后退出/,
  )
  assert.doesNotMatch(sellerReply, /必须创建新的 messages=true ARID/)
  assert.doesNotMatch(sellerReply, /--ready-context-file/)
  assert.doesNotMatch(sellerReply, /dataset context/i)
  assert.doesNotMatch(sellerReply, /否则只能给出[^\n。]*通用回复模板/)
})

test('seller reply supports explicit generate-and-send as one optimal reply without a second confirmation', () => {
  const sellerReply = read(
    path.join(CHAT_ANALYSIS_DIR, 'references', 'seller-reply', 'seller-reply.md'),
  )
  const dealAssist = read(
    path.join(CHAT_ANALYSIS_DIR, 'references', 'seller-reply', 'deal-assist.md'),
  )
  const activateMarketing = read(
    path.join(CHAT_ANALYSIS_DIR, 'references', 'seller-reply', 'activate-marketing.md'),
  )
  const batchTemplate = read(
    path.join(CHAT_ANALYSIS_DIR, 'references', 'seller-reply', 'batch-reply-template.md'),
  )

  assert.match(sellerReply, /`direct_send`[\s\S]*每个获批买家只生成 1 个最优回复/)
  assert.match(sellerReply, /“生成回复并发送给 Summer”/)
  assert.match(sellerReply, /“生成可发送的话术”[\s\S]*不能视为真实发送授权/)
  assert.match(sellerReply, /`delivery_mode=direct_send`[\s\S]*只生成一个 `reply_default\.txt`/)
  assert.match(sellerReply, /固定执行 `send-message --scheme-id default --yes`[\s\S]*不得再输出“是否发送”或要求选择方案/)
  assert.match(sellerReply, /已有 `reply_default\.txt`[\s\S]*本轮新生成[\s\S]*覆盖/)
  assert.match(sellerReply, /既有 `reply_1\.txt` \/ `reply_2\.txt` \/ `reply_3\.txt`[\s\S]*精确选择本轮 `reply_default\.txt`/)
  assert.match(sellerReply, /写入或非空校验失败时停止发送/)
  assert.match(sellerReply, /同一买家存在多个可发送会话且用户未指定[\s\S]*不得发送/)
  assert.match(sellerReply, /失败项不得自动重试/)
  assert.match(dealAssist, /`delivery_mode=direct_send` 时只生成 \*\*1 条最优回复\*\*/)
  assert.match(activateMarketing, /`delivery_mode=direct_send` 时只生成 \*\*1 条最优回复\*\*/)
  assert.match(batchTemplate, /本文件只用于 `delivery_mode=preview`/)
  assert.match(batchTemplate, /`delivery_mode=direct_send` 时不得使用本模板、不得生成重点买家多方案/)
})

test('chat analysis docs and synthetic tests never embed the inspected local Ready path', () => {
  const files = [
    ...DOCUMENTS,
    path.join(CHAT_ANALYSIS_DIR, 'scripts', 'store-analysis-facts.js'),
    path.join(CHAT_ANALYSIS_DIR, 'scripts', 'store-analysis-facts.test.js'),
  ]
  for (const filePath of files) {
    const content = read(filePath)
    assert.doesNotMatch(content, /\/Users\/[^/\s]+\/\.accio/)
    assert.doesNotMatch(content, /chat_\d{8}_today_\d+/)
  }
})
