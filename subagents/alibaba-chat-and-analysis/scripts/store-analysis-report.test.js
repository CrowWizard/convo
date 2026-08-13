'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const test = require('node:test')

const {
  AI_PROSE_SCHEMA,
  AI_SCHEMA,
  INSIGHT_PLAN_SCHEMA,
  RENDERER_ID,
  RENDERER_VERSION,
  RECEIPT_SCHEMA,
  TEMPLATE_HASH,
  buildInsightPlan,
  buildReportData,
  validateRenderedHtml,
  validateAiInsights,
  verifyReportBundle,
  writeReport,
} = require('./store-analysis-report')

const SCRIPT_PATH = path.join(__dirname, 'store-analysis-report.js')

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

function writeJson(dir, name, value) {
  const filePath = path.join(dir, name)
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  return filePath
}

function refreshDescriptor(descriptor, filePath) {
  const bytes = fs.readFileSync(filePath)
  descriptor.path = filePath
  descriptor.sha256 = sha256(bytes)
  descriptor.bytes = bytes.length
}

function fixtureFacts(overrides = {}) {
  const secretToken = `sha256:${'a'.repeat(64)}`
  const secretAliId = '90071992547409931234'
  const secretPath = '/Users/example/private/ready/dataset_manifest.json'
  return {
    schema_version: 'chat-analysis-store-facts/v1',
    generated_at: '2026-08-03T01:00:00.000Z',
    analysis_request_id: 'analysis-secret-request',
    coverage: {
      status: 'complete',
      partial: false,
      warnings: [],
      conversations_without_messages: 1,
      source_failure_count: 0,
      source_warning_count: 0,
      ...overrides.coverage,
    },
    sources: {
      conversation_file: secretPath,
      conversation_sha256: 'b'.repeat(64),
      message_file: '/private/tmp/messages_ready.json',
      message_sha256: 'c'.repeat(64),
      ready_manifest_ref: 'ready/analysis-secret-request/dataset_manifest.json',
      ready_token: secretToken,
    },
    scope: { domain: 'icbu', accountIds: [secretAliId] },
    date_range: {
      start_date: '2026-07-01',
      end_date: '2026-07-31',
      timezone: 'Asia/Shanghai',
    },
    account_scope: {
      total_accounts: 1,
      accounts: [secretAliId],
      succeeded_accounts: [secretAliId],
      failed_accounts: 0,
      failure_ratio: 0,
    },
    totals: {
      total_input_conversations: 12,
      total_conversations: 12,
      total_conversations_with_messages: 11,
      total_messages: 38,
      total_parts: 1,
      failed_parts: 0,
    },
    country_distribution_all_conversations: [
      { country: 'US', conversations: 7, buyers: 6 },
      { country: 'DE', conversations: 5, buyers: 4 },
    ],
    country_distribution_with_messages: [
      { country: 'US', conversations: 6, buyers: 5 },
      { country: 'DE', conversations: 5, buyers: 4 },
    ],
    message_signals: {
      buyer_asked_photo_video_conversations: 3,
      buyer_asked_photo_video_pct_of_message_conversations: 27,
      seller_mentioned_manager_conversations: 2,
      seller_mentioned_manager_pct_of_message_conversations: 18,
      both_photo_video_and_manager_conversations: 1,
      both_photo_video_and_manager_pct_of_message_conversations: 9,
      examples: [],
    },
    product_signals: [{
      product_name: overrides.productName || 'Solar Light',
      conversation_mentions: 4,
      message_mentions: 5,
      buyer_message_mentions: 4,
      unique_buyers: 3,
      countries: ['US', 'DE'],
      examples: [],
    }],
    buyer_priority_signals: [{
      contactName: overrides.contactName || 'Casey',
      country: 'US',
      contactLevel: 'L3',
      unreadMessageCount: 2,
      merchantUnreadMessageCount: 2,
      messageCount: 4,
      buyerMessageCount: 2,
      buyerTextMessageCount: 2,
      buyerIntentScore: 80,
      followUpUrgencyScore: 4,
      engagementScore: 0,
      priorityScore: 84,
      score: 84,
      intent: 'high',
      priority: 'high',
      signals: ['price/quote', 'quantity/order'],
      intentSignals: ['price/quote', 'quantity/order'],
      urgencySignals: [],
      products: ['Solar Light'],
      latestBuyerTime: '2026-07-20T10:00:00+08:00',
      latestBuyerMessage: 'Please quote.',
      evidenceBuyerTime: '2026-07-20T10:00:00+08:00',
      evidenceBuyerMessage: overrides.evidence || 'Please quote and advise delivery time.',
      recommendedAction: 'Provide a concrete quote.',
    }],
    top_unread_contacts: [{
      contactName: overrides.contactName || 'Casey',
      country: 'US',
      contactLevel: 'L3',
      unreadMessageCount: 2,
      merchantUnreadMessageCount: 2,
      hasUnread: true,
    }],
  }
}

function fixtureAi(overrides = {}) {
  return {
    schemaVersion: AI_SCHEMA,
    sections: [{
      id: 'overall_assessment',
      slot: 'executive_narrative',
      kind: 'inference',
      title: overrides.title || '优先承接高意向客户',
      text: overrides.text || '有效需求已经出现，应优先提升报价完整度和跟进连续性。',
      fact_refs: overrides.factRefs || ['fact.totals.conversationsWithMessages', 'fact.buyer.0'],
      evidence_refs: overrides.evidenceRefs || ['evidence.buyer.0'],
      confidence: 'high',
      validation_plan: '抽查相关会话的报价要素和后续回复。',
    }],
  }
}

function fixtureAiProse(facts = fixtureFacts(), overrides = {}) {
  const reportData = buildReportData(facts, {
    runId: 'fixture-plan',
    createdAt: '2026-08-03T01:00:00.000Z',
  })
  const plan = buildInsightPlan(reportData)
  const items = {}
  for (const item of plan.items) {
    items[item.id] = {
      title: `关于${item.slot}的判断`,
      text: '相关经营信号值得关注，建议结合会话上下文持续跟进。',
      ...(item.validation_plan_required
        ? { validation_plan: '复核对应会话的需求表达、商家回复和后续进展。' }
        : {}),
    }
  }
  for (const [id, value] of Object.entries(overrides)) {
    if (value === null) delete items[id]
    else items[id] = value
  }
  return {
    plan,
    prose: {
      schemaVersion: AI_PROSE_SCHEMA,
      items,
    },
  }
}

function strictReportData(facts = fixtureFacts(), runId = 'strict-validation') {
  return buildReportData(facts, {
    runId,
    createdAt: '2026-08-03T01:00:00.000Z',
  })
}

function fixtureFactsWithSecondBuyer() {
  const facts = fixtureFacts()
  facts.buyer_priority_signals.push({
    ...facts.buyer_priority_signals[0],
    contactName: 'Jordan',
    country: 'DE',
    priorityScore: 72,
    score: 72,
    evidenceBuyerMessage: 'Please share product options and delivery terms.',
  })
  return facts
}

function createCase(t, facts = fixtureFacts(), ai = fixtureAi(), runId = 'run-001') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-report-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const factsFile = writeJson(root, 'analysis_facts.json', facts)
  const aiFile = ai ? writeJson(root, 'ai_insights.json', ai) : ''
  const outputDir = path.join(root, 'reports', runId)
  return { aiFile, factsFile, outputDir, root, runId }
}

test('renders a successful self-contained report and a verifiable delivery receipt', (t) => {
  const input = createCase(t)
  const result = writeReport(input)
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const htmlBytes = fs.readFileSync(result.htmlPath)
  const html = htmlBytes.toString('utf8')

  assert.equal(receipt.schemaVersion, RECEIPT_SCHEMA)
  assert.equal(receipt.status, 'success')
  assert.equal(receipt.profile, 'store-analysis')
  assert.equal(receipt.deliveryMode, 'artifact_report')
  assert.equal(receipt.runId, input.runId)
  assert.equal(receipt.aiInsightsApplied, true)
  assert.deepEqual(receipt.aiEnhancement, {
    status: 'complete',
    acceptedCount: 1,
    rejectedCount: 0,
  })
  assert.deepEqual(receipt.renderer, {
    id: RENDERER_ID,
    version: RENDERER_VERSION,
    templateHash: TEMPLATE_HASH,
  })
  assert.equal(RENDERER_VERSION, '1.2.0')
  assert.equal(receipt.artifacts[0].path, result.htmlPath)
  assert.equal(receipt.artifacts[0].bytes, htmlBytes.length)
  assert.equal(receipt.artifacts[0].sha256, sha256(htmlBytes))
  assert.equal(receipt.factsSha256, sha256(fs.readFileSync(input.factsFile)))
  assert.deepEqual(receipt.inputs.facts, {
    path: input.factsFile,
    sha256: sha256(fs.readFileSync(input.factsFile)),
    bytes: fs.statSync(input.factsFile).size,
  })
  assert.equal(receipt.inputs.reportData.path, result.reportDataPath)
  assert.equal(receipt.inputs.insightPlan.path, result.insightPlanPath)
  assert.equal(receipt.inputs.insightPlan.sha256, sha256(fs.readFileSync(result.insightPlanPath)))
  assert.equal(receipt.inputs.aiProse, null)
  assert.equal(receipt.inputs.aiInsights.path, result.aiInsightsPath)
  assert.notEqual(result.aiInsightsPath, input.aiFile)
  assert.equal(receipt.inputs.aiInsights.sha256, sha256(fs.readFileSync(result.aiInsightsPath)))
  assert.equal(receipt.validation.safeToPresent, true)
  assert.deepEqual(receipt.validation.unresolvedPlaceholders, [])
  assert.deepEqual(receipt.validation.externalResources, [])
  assert.deepEqual(validateRenderedHtml(html), {
    safeToPresent: true,
    rendererMarkerValid: true,
    cspValid: true,
    noScripts: true,
    unresolvedPlaceholders: [],
    externalResources: [],
  })
  assert.match(html, /Content-Security-Policy/)
  assert.match(html, /分析范围：本次选定账号/)
  assert.match(html, /数据依据：有消息会话：11 · Casey：高优先级，2 条商家未读/)
  assert.match(html, /<h2>报告摘要与数据口径<\/h2>/)
  assert.match(html, /完整覆盖/)
  assert.match(html, /12 个会话 \/ 38 条消息/)
  assert.match(html, /<span>当前清单最高优先级<\/span><strong>高（1 条）<\/strong>/)
  assert.match(html, /<span>当前清单高意向会话<\/span><strong>1 条<\/strong>/)
  assert.match(html, /会话按对话记录统计，不等同于独立询盘或独立买家/)
  assert.match(html, /纳入会话/)
  assert.match(html, /有消息会话/)
  assert.match(html, /<h2>重点买家跟进清单<\/h2>/)
  assert.match(html, /联系人等级/)
  assert.match(html, /规则优先级分/)
  assert.match(html, /<td>84<\/td>/)
  assert.match(html, /Solar Light/)
  assert.match(html, /2026-07-20T10:00:00\+08:00 · Please quote and advise delivery time\./)
  assert.match(html, /<blockquote><time>2026-07-20T10:00:00\+08:00<\/time><br>Please quote and advise delivery time\.<\/blockquote>/)
  assert.match(html, /提供包含价格、起订量、运费和交期的完整报价。/)
  assert.match(html, /<h2>未读待处理队列<\/h2>/)
  assert.match(html, /会话快照中的商家当前\/累计未读数/)
  assert.match(html, /不等于本分析周期新增未读，也不代表买家采购意向/)
  assert.doesNotMatch(html, /(?:fact|evidence|subject)\.(?:buyer|unread)\./)
  assert.doesNotMatch(html, /90071992547409931234/)
  assert.doesNotMatch(html, /<script\b|https?:\/\//i)
  assert.equal((html.match(/<h2>核心数据<\/h2>/g) || []).length, 1)
  const reportData = JSON.parse(fs.readFileSync(result.reportDataPath, 'utf8'))
  const insightPlan = JSON.parse(fs.readFileSync(result.insightPlanPath, 'utf8'))
  assert.equal(insightPlan.schemaVersion, INSIGHT_PLAN_SCHEMA)
  assert.deepEqual(insightPlan, buildInsightPlan(reportData))
  assert.equal(receipt.validation.planItemCount, insightPlan.items.length)
  assert.equal(
    Object.hasOwn(
      reportData.aiContract.fact_refs.find((item) => item.ref === 'fact.totals.totalConversations'),
      'subject_ref',
    ),
    false,
  )
  assert.equal(
    reportData.aiContract.fact_refs.find((item) => item.ref === 'fact.buyer.0').subject_ref,
    'subject.buyer.0',
  )
  assert.equal(reportData.aiContract.section_policy.object_owner_match, 'exact_subject_ref')
  assert.equal(reportData.aiContract.text_policy.numeric_literals, 'forbidden')
  assert.deepEqual(
    reportData.aiContract.subject_bundles.find((item) => item.subject_ref === 'subject.buyer.0'),
    {
      subject_ref: 'subject.buyer.0',
      subject_kind: 'buyer',
      fact_refs: ['fact.buyer.0'],
      evidence_refs: ['evidence.buyer.0'],
    },
  )
  assert.deepEqual(verifyReportBundle({ receipt, runDir: input.outputDir }), {
    valid: true,
    safeToPresent: true,
    runId: input.runId,
    htmlPath: result.htmlPath,
    sha256: receipt.artifacts[0].sha256,
    bytes: receipt.artifacts[0].bytes,
    status: 'success',
  })
})

test('emits a deterministic insight plan, binds it in the receipt, and marks the first pass not_requested', (t) => {
  const facts = fixtureFacts()
  const first = createCase(t, facts, null, 'plan-first')
  const second = createCase(t, facts, null, 'plan-second')
  const firstResult = writeReport(first)
  const secondResult = writeReport(second)
  const firstPlan = JSON.parse(fs.readFileSync(firstResult.insightPlanPath, 'utf8'))
  const secondPlan = JSON.parse(fs.readFileSync(secondResult.insightPlanPath, 'utf8'))
  const receipt = JSON.parse(fs.readFileSync(firstResult.receiptPath, 'utf8'))

  assert.equal(firstPlan.schemaVersion, INSIGHT_PLAN_SCHEMA)
  assert.deepEqual(firstPlan, secondPlan)
  assert.equal(receipt.inputs.insightPlan.path, firstResult.insightPlanPath)
  assert.equal(receipt.inputs.insightPlan.sha256, sha256(fs.readFileSync(firstResult.insightPlanPath)))
  assert.equal(receipt.inputs.aiProse, null)
  assert.equal(receipt.inputs.aiInsights, null)
  assert.equal(receipt.aiInsightsApplied, false)
  assert.deepEqual(receipt.aiEnhancement, {
    status: 'not_requested',
    acceptedCount: 0,
    rejectedCount: 0,
  })
  assert.equal(receipt.status, 'partial')
  assert.equal(receipt.validation.safeToPresent, true)
  assert.equal(verifyReportBundle({ receipt, runDir: first.outputDir }).valid, true)
})

test('--ai-prose compiles keyed copy with program-owned slot, subject, facts, and evidence', (t) => {
  const facts = fixtureFacts()
  const input = createCase(t, facts, null, 'keyed-prose')
  const { plan } = fixtureAiProse(facts)
  const planned = plan.items.find((item) => item.id === 'buyer_insight_1')
  const proseFile = writeJson(input.root, 'ai_prose_input.json', {
    schemaVersion: AI_PROSE_SCHEMA,
    items: {
      buyer_insight_1: {
        title: '采购条件表达清晰',
        text: '这位买家已经表达具体诉求，适合尽快确认关键条件并承诺下一步。',
        validation_plan: '复核对应会话中的需求、回复和后续进展。',
        fact_refs: ['fact.unknown.metric'],
        subject_ref: 'subject.buyer.999',
      },
    },
  })
  const result = writeReport({ ...input, aiProseFile: proseFile })
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const canonicalProse = JSON.parse(fs.readFileSync(result.aiProsePath, 'utf8'))
  const canonicalAi = JSON.parse(fs.readFileSync(result.aiInsightsPath, 'utf8'))
  const section = canonicalAi.sections[0]

  assert.deepEqual(Object.keys(canonicalProse.items), ['buyer_insight_1'])
  assert.deepEqual(Object.keys(canonicalProse.items.buyer_insight_1), ['title', 'text', 'validation_plan'])
  assert.deepEqual(canonicalProse.rejected, [])
  assert.equal(section.id, planned.id)
  assert.equal(section.slot, planned.slot)
  assert.equal(section.kind, planned.kind)
  assert.equal(section.subject_ref, planned.subject_ref)
  assert.deepEqual(section.fact_refs, planned.fact_refs)
  assert.deepEqual(section.evidence_refs, planned.evidence_refs)
  assert.equal(section.confidence, planned.confidence)
  assert.equal(receipt.inputs.aiProse.path, result.aiProsePath)
  assert.equal(receipt.inputs.aiInsights.path, result.aiInsightsPath)
  assert.deepEqual(receipt.aiEnhancement, {
    status: 'partial',
    acceptedCount: 1,
    rejectedCount: 0,
  })
  assert.equal(verifyReportBundle({ receipt, runDir: input.outputDir }).valid, true)
})

test('--ai-prose accepts natural Chinese quantities such as 两位 and 一个', (t) => {
  const facts = fixtureFacts()
  const input = createCase(t, facts, null, 'chinese-quantities')
  const proseFile = writeJson(input.root, 'ai_prose_input.json', {
    schemaVersion: AI_PROSE_SCHEMA,
    items: {
      product_insight_1: {
        title: '一个值得继续观察的产品方向',
        text: '即使只有两位买家表达相似诉求，也可以先视为第一轮信号并继续验证。',
      },
    },
  })
  const result = writeReport({ ...input, aiProseFile: proseFile })
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const html = fs.readFileSync(result.htmlPath, 'utf8')

  assert.equal(receipt.aiEnhancement.acceptedCount, 1)
  assert.equal(receipt.aiEnhancement.rejectedCount, 0)
  assert.match(html, /一个值得继续观察的产品方向/)
  assert.match(html, /两位买家表达相似诉求/)
})

test('--ai-prose drops a bare-placeholder item while preserving valid copy', (t) => {
  const facts = fixtureFacts()
  const input = createCase(t, facts, null, 'partial-prose')
  const proseFile = writeJson(input.root, 'ai_prose_input.json', {
    schemaVersion: AI_PROSE_SCHEMA,
    items: {
      product_insight_1: {
        title: '产品信号值得继续验证',
        text: '相关需求已经出现，适合继续观察场景和采购条件。',
      },
      primary_market: {
        title: '主要市场为{}',
        text: '该市场值得优先准备报价和素材。',
      },
    },
  })
  const result = writeReport({ ...input, aiProseFile: proseFile })
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const canonicalProse = JSON.parse(fs.readFileSync(result.aiProsePath, 'utf8'))
  const html = fs.readFileSync(result.htmlPath, 'utf8')

  assert.deepEqual(receipt.aiEnhancement, {
    status: 'partial',
    acceptedCount: 1,
    rejectedCount: 1,
  })
  assert.equal(receipt.validation.aiValid, false)
  assert.deepEqual(canonicalProse.rejected, [{
    id: 'primary_market',
    code: 'unresolved_placeholder',
    field: 'title',
  }])
  assert.match(html, /产品信号值得继续验证/)
  assert.doesNotMatch(html, /主要市场为\{\}|\{\}/)
  assert.equal(validateRenderedHtml(html).safeToPresent, true)
  assert.equal(verifyReportBundle({ receipt, runDir: input.outputDir }).valid, true)
})

test('--ai-prose falls back to a safe facts-only report when all supplied items are invalid', (t) => {
  const facts = fixtureFacts()
  const input = createCase(t, facts, null, 'unavailable-prose')
  const proseFile = writeJson(input.root, 'ai_prose_input.json', {
    schemaVersion: AI_PROSE_SCHEMA,
    items: {
      product_insight_1: {
        title: '产品机会{}',
        text: '相关需求值得关注。',
      },
    },
  })
  const result = writeReport({ ...input, aiProseFile: proseFile })
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const canonicalAi = JSON.parse(fs.readFileSync(result.aiInsightsPath, 'utf8'))
  const html = fs.readFileSync(result.htmlPath, 'utf8')

  assert.deepEqual(receipt.aiEnhancement, {
    status: 'unavailable',
    acceptedCount: 0,
    rejectedCount: 1,
  })
  assert.equal(receipt.aiInsightsApplied, false)
  assert.equal(receipt.status, 'partial')
  assert.deepEqual(canonicalAi.sections, [])
  assert.doesNotMatch(html, /产品机会\{\}|\{\}/)
  assert.equal(receipt.validation.safeToPresent, true)
  assert.equal(verifyReportBundle({ receipt, runDir: input.outputDir }).valid, true)
})

test('renders explicit empty states for buyer follow-up and unread queues', (t) => {
  const facts = fixtureFacts()
  facts.buyer_priority_signals = []
  facts.top_unread_contacts = []
  const input = createCase(t, facts, null, 'empty-operational-queues')
  const result = writeReport(input)
  const html = fs.readFileSync(result.htmlPath, 'utf8')

  assert.match(html, /<span>当前清单最高优先级<\/span><strong>暂无<\/strong>/)
  assert.match(html, /<span>当前清单高意向会话<\/span><strong>0 条<\/strong>/)
  assert.match(html, /<h2>重点买家跟进清单<\/h2>[\s\S]*?<p class="empty">暂无数据<\/p>/)
  assert.match(html, /<h2>未读待处理队列<\/h2>[\s\S]*?<p class="empty">暂无数据<\/p>/)
  assert.match(html, /不等于本分析周期新增未读，也不代表买家采购意向/)
  assert.doesNotMatch(html, /(?:fact|evidence|subject)\.(?:buyer|unread)\./)
  assert.equal(validateRenderedHtml(html).safeToPresent, true)
})

test('wraps and escapes long buyer evidence, product, and follow-up text', (t) => {
  const facts = fixtureFacts()
  const longProduct = `Outdoor Solar Light ${'custom weatherproof configuration '.repeat(4)}`
  const longEvidence = `Please quote <priority> & confirm delivery. ${'We need specification details and packaging options. '.repeat(5)}`
  const longAction = `Prepare a scoped quote & response. ${'Confirm product configuration, packaging, and delivery assumptions. '.repeat(4)}`
  facts.buyer_priority_signals[0].products = [longProduct]
  facts.buyer_priority_signals[0].evidenceBuyerMessage = longEvidence
  facts.buyer_priority_signals[0].recommendedAction = longAction
  const input = createCase(t, facts, null, 'long-follow-up-content')
  const result = writeReport(input)
  const html = fs.readFileSync(result.htmlPath, 'utf8')

  assert.match(html, /<table class="follow-up-table">/)
  assert.match(html, /class="cell-wrap"/)
  assert.match(html, /Outdoor Solar Light custom weatherproof configuration/)
  assert.match(html, /Please quote &lt;priority&gt; &amp; confirm delivery\./)
  assert.match(html, /Prepare a scoped quote &amp; response\./)
  assert.doesNotMatch(html, /<priority>/)
  assert.equal(validateRenderedHtml(html).safeToPresent, true)
})

test('rejects an AI section with an unknown fact ref', (t) => {
  const facts = fixtureFacts()
  assert.throws(
    () => validateAiInsights(
      fixtureAi({ factRefs: ['fact.unknown.metric'] }),
      strictReportData(facts),
      [],
    ),
    /references unknown fact fact\.unknown\.metric/,
  )
})

test('rejects AI prose containing model-authored numeric literals', (t) => {
  const facts = fixtureFacts()
  assert.throws(
    () => validateAiInsights(
      fixtureAi({ text: '预计可以提升 20% 的转化表现。' }),
      strictReportData(facts),
      [],
    ),
    /must not contain numeric literals or percentages/,
  )
})

test('allows ordinary Chinese written quantities while keeping numeric literals forbidden', () => {
  const facts = fixtureFacts()
  const precisePhrases = ['百分之八十', '三成', '两位买家', '一个会话', '十条消息', '第一名']
  for (let index = 0; index < precisePhrases.length; index += 1) {
    assert.doesNotThrow(() => validateAiInsights(
      fixtureAi({ text: `该信号涉及${precisePhrases[index]}，建议结合数据依据判断。` }),
      strictReportData(facts, `written-number-${index}`),
      [],
    ))
  }
  assert.throws(
    () => validateAiInsights(
      fixtureAi({ text: '该信号涉及 2 位买家，建议优先处理。' }),
      strictReportData(facts),
      [],
    ),
    /must not contain numeric literals or percentages/,
  )
})

test('renders the deterministic subject label for a subject-specific insight', (t) => {
  const ai = {
    schemaVersion: AI_SCHEMA,
    sections: [{
      id: 'buyer_observation',
      slot: 'customer_insights',
      kind: 'observation',
      title: '采购条件表达明确',
      text: '对方已主动询问报价和交付安排，适合优先承接。',
      fact_refs: ['fact.totals.totalConversations', 'fact.buyer.0'],
      evidence_refs: ['evidence.buyer.0'],
      subject_ref: 'subject.buyer.0',
      confidence: 'high',
    }],
  }
  const input = createCase(t, fixtureFacts(), ai, 'subject-case')
  const result = writeReport(input)
  const html = fs.readFileSync(result.htmlPath, 'utf8')
  assert.match(html, /<strong>分析对象：<\/strong>Casey/)
})

test('binds buyer and unread facts from the same source conversation to one subject', (t) => {
  const facts = fixtureFacts()
  facts.buyer_priority_signals[0].subjectKey = 'a'.repeat(24)
  facts.top_unread_contacts[0].subjectKey = 'a'.repeat(24)
  const ai = {
    schemaVersion: AI_SCHEMA,
    sections: [{
      id: 'buyer_unread_observation',
      slot: 'customer_insights',
      kind: 'observation',
      title: '未读积压需要优先处理',
      text: '该买家的消息承接存在积压，建议先核对真实需求并恢复跟进。',
      fact_refs: ['fact.buyer.0', 'fact.unread.0'],
      evidence_refs: ['evidence.buyer.0'],
      subject_ref: 'subject.buyer.0',
      confidence: 'high',
    }],
  }
  const input = createCase(t, facts, ai, 'shared-source-subject')
  const result = writeReport(input)
  const reportData = JSON.parse(fs.readFileSync(result.reportDataPath, 'utf8'))
  assert.equal(
    reportData.aiContract.fact_refs.find((item) => item.ref === 'fact.unread.0').subject_ref,
    'subject.buyer.0',
  )
  assert.equal(
    reportData.aiContract.subject_refs.some((item) => item.ref === 'subject.unread.0'),
    false,
  )
  assert.deepEqual(
    reportData.aiContract.subject_bundles.find((item) => item.subject_ref === 'subject.buyer.0').fact_refs,
    ['fact.buyer.0', 'fact.unread.0'],
  )
})

test('does not merge same-label buyer and unread rows with different source identities', (t) => {
  const facts = fixtureFacts()
  facts.buyer_priority_signals[0].subjectKey = 'a'.repeat(24)
  facts.top_unread_contacts[0].subjectKey = 'b'.repeat(24)
  const ai = {
    schemaVersion: AI_SCHEMA,
    sections: [{
      id: 'buyer_unread_mismatch',
      slot: 'customer_insights',
      kind: 'observation',
      title: '未读积压需要优先处理',
      text: '该买家的消息承接存在积压，建议先核对真实需求并恢复跟进。',
      fact_refs: ['fact.buyer.0', 'fact.unread.0'],
      evidence_refs: ['evidence.buyer.0'],
      subject_ref: 'subject.buyer.0',
      confidence: 'high',
    }],
  }
  assert.throws(
    () => validateAiInsights(ai, strictReportData(facts, 'different-source-subjects'), []),
    /fact fact\.unread\.0 belongs to subject\.unread\.0, not subject\.buyer\.0/,
  )
})

test('legacy --ai salvages valid sections and records invalid sections without blocking delivery', (t) => {
  const ai = {
    schemaVersion: AI_SCHEMA,
    sections: [
      {
        id: 'buyer_unread_mismatch',
        slot: 'customer_insights',
        kind: 'observation',
        title: '未读积压需要优先处理',
        text: '该买家的消息承接存在积压，建议先核对真实需求并恢复跟进。',
        fact_refs: ['fact.buyer.0', 'fact.unread.0'],
        evidence_refs: ['evidence.buyer.0'],
        subject_ref: 'subject.buyer.0',
        confidence: 'high',
      },
      {
        id: 'product_inference',
        slot: 'market_product_analysis',
        kind: 'observation',
        title: '产品需求可能形成机会',
        text: '相关产品已经获得关注，适合继续观察市场反馈。',
        fact_refs: ['fact.product.0'],
        evidence_refs: [],
        confidence: 'medium',
      },
      {
        id: 'follow_up_recommendation',
        slot: 'recommendations',
        kind: 'recommendation',
        title: '分层处理重点线索',
        text: '建议先处理高意向需求，再持续核对跟进状态。',
        fact_refs: ['fact.buyer.0'],
        evidence_refs: [],
        confidence: 'high',
        validation_plan: '检查 24 小时内的回复情况。',
      },
    ],
  }
  const input = createCase(t, fixtureFacts(), ai, 'aggregate-ai-errors')
  const result = writeReport(input)
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const canonical = JSON.parse(fs.readFileSync(result.aiInsightsPath, 'utf8'))

  assert.equal(receipt.status, 'partial')
  assert.deepEqual(receipt.aiEnhancement, {
    status: 'partial',
    acceptedCount: 1,
    rejectedCount: 2,
  })
  assert.equal(receipt.validation.aiValid, false)
  assert.deepEqual(canonical.sections.map((section) => section.id), ['product_inference'])
  assert.equal(receipt.validation.safeToPresent, true)
  assert.equal(verifyReportBundle({ receipt, runDir: input.outputDir }).valid, true)
})

test('rejects a subject section that cites an object fact owned by another subject', (t) => {
  const ai = {
    schemaVersion: AI_SCHEMA,
    sections: [{
      id: 'buyer_mismatched_fact',
      slot: 'customer_insights',
      kind: 'observation',
      title: '采购条件表达明确',
      text: '对方已主动表达需求，适合优先承接。',
      fact_refs: ['fact.totals.totalConversations', 'fact.buyer.1'],
      evidence_refs: ['evidence.buyer.0'],
      subject_ref: 'subject.buyer.0',
      confidence: 'high',
    }],
  }
  const facts = fixtureFactsWithSecondBuyer()
  assert.throws(
    () => validateAiInsights(ai, strictReportData(facts, 'mismatched-fact-owner'), []),
    /fact fact\.buyer\.1 belongs to subject\.buyer\.1, not subject\.buyer\.0/,
  )
})

test('rejects evidence owned by a different subject', (t) => {
  const ai = {
    schemaVersion: AI_SCHEMA,
    sections: [{
      id: 'buyer_mismatched_evidence',
      slot: 'customer_insights',
      kind: 'observation',
      title: '采购条件表达明确',
      text: '对方已主动表达需求，适合优先承接。',
      fact_refs: ['fact.buyer.0'],
      evidence_refs: ['evidence.buyer.1'],
      subject_ref: 'subject.buyer.0',
      confidence: 'high',
    }],
  }
  const facts = fixtureFactsWithSecondBuyer()
  assert.throws(
    () => validateAiInsights(ai, strictReportData(facts, 'mismatched-evidence-owner'), []),
    /evidence evidence\.buyer\.1 does not belong to subject\.buyer\.0/,
  )
})

test('requires same-buyer evidence for customer insights even when same-buyer facts exist', (t) => {
  const ai = {
    schemaVersion: AI_SCHEMA,
    sections: [{
      id: 'buyer_without_evidence',
      slot: 'customer_insights',
      kind: 'observation',
      title: '采购条件表达明确',
      text: '对方已表现出值得关注的采购倾向。',
      fact_refs: ['fact.totals.totalConversations', 'fact.buyer.0'],
      evidence_refs: [],
      subject_ref: 'subject.buyer.0',
      confidence: 'medium',
    }],
  }
  const facts = fixtureFacts()
  assert.throws(
    () => validateAiInsights(ai, strictReportData(facts, 'buyer-without-evidence'), []),
    /requires at least one evidence_ref owned by subject\.buyer\.0/,
  )
})

test('does not let global facts stand in for subject-owned support', (t) => {
  const ai = {
    schemaVersion: AI_SCHEMA,
    sections: [{
      id: 'product_global_only',
      slot: 'root_cause_hypotheses',
      kind: 'hypothesis',
      title: '承接信息可能不够完整',
      text: '现有沟通可能尚未覆盖关键决策条件。',
      fact_refs: ['fact.totals.totalConversations'],
      evidence_refs: [],
      subject_ref: 'subject.product.0',
      confidence: 'low',
      validation_plan: '复核相关会话中的报价信息与交付说明。',
    }],
  }
  const facts = fixtureFacts()
  assert.throws(
    () => validateAiInsights(ai, strictReportData(facts, 'global-only-subject'), []),
    /must cite at least one fact or evidence owned by subject\.product\.0/,
  )
})

test('escapes all facts and AI prose before inserting it into HTML', (t) => {
  const facts = fixtureFacts({
    productName: '<script>alert("product")</script>',
    contactName: '<img src=x onerror="alert(1)">',
    evidence: '<b>Need quote & delivery</b>',
  })
  const ai = fixtureAi({
    title: '客户 & 商品机会',
    text: '建议比较 A < B 与 C > D 的承接差异，并保留“原始判断”。',
  })
  const input = createCase(t, facts, ai, 'escape-case')
  const result = writeReport(input)
  const html = fs.readFileSync(result.htmlPath, 'utf8')

  assert.match(html, /客户 &amp; 商品机会/)
  assert.match(html, /A &lt; B 与 C &gt; D/)
  assert.match(html, /&lt;script&gt;alert\(&quot;product&quot;\)&lt;\/script&gt;/)
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/)
  assert.match(html, /&lt;b&gt;Need quote &amp; delivery&lt;\/b&gt;/)
  assert.doesNotMatch(html, /<script>|<img src=x|<b>Need quote/)
  assert.equal(validateRenderedHtml(html).safeToPresent, true)
})

test('removes Ready tokens, AliIDs, source paths, and URLs from user-visible artifacts', (t) => {
  const facts = fixtureFacts({
    contactName: '90071992547409931234',
    evidence: 'token sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa at /Users/example/private/file and https://evil.invalid/x',
    coverage: {
      status: 'partial',
      partial: true,
      warnings: [
        'retry /private/tmp/messages_ready.json with ready/analysis-secret-request/dataset_manifest.json',
      ],
    },
  })
  const input = createCase(t, facts, null, 'facts-only')
  const result = writeReport(input)
  const html = fs.readFileSync(result.htmlPath, 'utf8')
  const reportData = fs.readFileSync(result.reportDataPath, 'utf8')
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))

  for (const content of [html, reportData]) {
    assert.doesNotMatch(content, /90071992547409931234/)
    assert.doesNotMatch(content, /sha256:a{64}/)
    assert.doesNotMatch(content, /\/Users\/example|\/private\/tmp|ready\/analysis-secret-request/)
    assert.doesNotMatch(content, /https:\/\/evil\.invalid/)
  }
  assert.doesNotMatch(reportData, /"sources"|ready_token|analysis_request_id|accountIds/)
  assert.match(html, /\[REDACTED(?:_(?:ID|TOKEN|PATH|URL))?\]/)
  assert.equal(receipt.status, 'partial')
  assert.equal(receipt.aiInsightsApplied, false)
  assert.equal(receipt.inputs.aiInsights, null)
  assert.equal(fs.existsSync(path.join(input.outputDir, 'ai_insights.json')), false)
  assert.equal(receipt.validation.safeToPresent, true)
  assert.match(receipt.warnings.join('\n'), /deterministic facts only/)
  assert.equal(verifyReportBundle({ receipt, runDir: input.outputDir }).valid, true)
})

test('removes internal conversation IDs from report data and HTML regardless of ID format', (t) => {
  const internalConversationIds = [
    '550e8400-e29b-41d4-a716-446655440000',
    '42',
    'conv-A9z',
  ]
  const facts = fixtureFacts({
    coverage: {
      status: 'partial',
      partial: true,
      unmatched_message_conversation_ids: internalConversationIds.slice(0, 2),
      ambiguous_message_conversation_ids: internalConversationIds.slice(2),
      warnings: [
        `message conversationId ${internalConversationIds[0]} has no matching source conversation`,
        `message conversationId ${internalConversationIds[1]} has no matching source conversation`,
        `message conversationId ${internalConversationIds[2]} cannot be matched unambiguously`,
      ],
    },
  })
  const input = createCase(t, facts, fixtureAi(), 'conversation-id-redaction')
  const result = writeReport(input)
  const reportDataText = fs.readFileSync(result.reportDataPath, 'utf8')
  const reportData = JSON.parse(reportDataText)
  const html = fs.readFileSync(result.htmlPath, 'utf8')
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))

  const visibleWarnings = reportData.coverage.warnings.join('\n')
  for (const conversationId of internalConversationIds) {
    assert.equal(visibleWarnings.includes(conversationId), false)
  }
  for (const content of [reportDataText, html]) {
    assert.equal(content.includes(internalConversationIds[0]), false)
    assert.equal(content.includes(internalConversationIds[2]), false)
    assert.doesNotMatch(content, /conversationId\s*[:=]?\s*42\b/i)
  }
  assert.match(visibleWarnings, /\[REDACTED\]/)
  assert.match(visibleWarnings, /conversationId \[REDACTED_ID\]/)
  assert.equal(verifyReportBundle({ receipt, runDir: input.outputDir }).valid, true)
})

test('deduplicates and caps large coverage warning sets while preserving exact counts and a full-set hash', (t) => {
  const warnings = Array.from({ length: 2048 }, (_, index) => `coverage warning ${index % 25}`)
  const facts = fixtureFacts({ coverage: { status: 'partial', partial: true, warnings } })
  const input = createCase(t, facts, fixtureAi(), 'many-warnings')
  const result = writeReport(input)
  const reportData = JSON.parse(fs.readFileSync(result.reportDataPath, 'utf8'))
  const receiptBytes = fs.readFileSync(result.receiptPath)
  const html = fs.readFileSync(result.htmlPath, 'utf8')

  assert.equal(reportData.coverage.warningInputCount, 2048)
  assert.equal(reportData.coverage.warningCount, 25)
  assert.equal(reportData.coverage.warningOmittedCount, 5)
  assert.equal(reportData.coverage.warnings.length, 20)
  assert.match(reportData.coverage.warningsSha256, /^[a-f0-9]{64}$/)
  assert.ok(receiptBytes.length < 256 * 1024)
  assert.match(html, /去重后覆盖说明 25 条/)
  assert.doesNotMatch(html, /失败账号|失败分片/)
  assert.match(html, /另有 5 条说明未展示/)
  const receipt = JSON.parse(receiptBytes.toString('utf8'))
  assert.equal(verifyReportBundle({ receipt, runDir: input.outputDir }).valid, true)
})

test('bundle verifier rejects a forged marker-bearing HTML even after receipt hash recomputation', (t) => {
  const input = createCase(t, fixtureFacts(), fixtureAi(), 'forged-html')
  const result = writeReport(input)
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const forged = fs.readFileSync(result.htmlPath, 'utf8').replace('固定模板生成', '伪造模板生成')
  assert.equal(validateRenderedHtml(forged).safeToPresent, true)
  fs.writeFileSync(result.htmlPath, forged, 'utf8')
  refreshDescriptor(receipt.artifacts[0], result.htmlPath)
  assert.throws(
    () => verifyReportBundle({ receipt, runDir: input.outputDir }),
    /report\.html does not match the canonical renderer output/,
  )
})

test('bundle verifier rejects rehashed report_data tampering', (t) => {
  const input = createCase(t, fixtureFacts(), fixtureAi(), 'tampered-report-data')
  const result = writeReport(input)
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const reportData = JSON.parse(fs.readFileSync(result.reportDataPath, 'utf8'))
  reportData.metrics[0].value += 1
  fs.writeFileSync(result.reportDataPath, `${JSON.stringify(reportData, null, 2)}\n`, 'utf8')
  refreshDescriptor(receipt.inputs.reportData, result.reportDataPath)
  assert.throws(
    () => verifyReportBundle({ receipt, runDir: input.outputDir }),
    /report_data\.json does not match the canonical renderer output/,
  )
})

test('bundle verifier rejects rehashed deterministic insight plan tampering', (t) => {
  const input = createCase(t, fixtureFacts(), null, 'tampered-insight-plan')
  const result = writeReport(input)
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const insightPlan = JSON.parse(fs.readFileSync(result.insightPlanPath, 'utf8'))
  insightPlan.items[0].prompt = '被篡改的模型提示。'
  fs.writeFileSync(result.insightPlanPath, `${JSON.stringify(insightPlan, null, 2)}\n`, 'utf8')
  refreshDescriptor(receipt.inputs.insightPlan, result.insightPlanPath)

  assert.throws(
    () => verifyReportBundle({ receipt, runDir: input.outputDir }),
    /insight_plan\.json does not match the canonical renderer output/,
  )
})

test('bundle verifier rejects rehashed canonical AI prose tampering', (t) => {
  const facts = fixtureFacts()
  const input = createCase(t, facts, null, 'tampered-ai-prose')
  const proseFile = writeJson(input.root, 'ai_prose_input.json', {
    schemaVersion: AI_PROSE_SCHEMA,
    items: {
      product_insight_1: {
        title: '产品信号值得继续验证',
        text: '相关需求已经出现，适合继续观察场景和采购条件。',
      },
    },
  })
  const result = writeReport({ ...input, aiProseFile: proseFile })
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const prose = JSON.parse(fs.readFileSync(result.aiProsePath, 'utf8'))
  prose.items.product_insight_1.text = '这段文字已被替换，不能再与编译后的洞察对应。'
  fs.writeFileSync(result.aiProsePath, `${JSON.stringify(prose, null, 2)}\n`, 'utf8')
  refreshDescriptor(receipt.inputs.aiProse, result.aiProsePath)

  assert.throws(
    () => verifyReportBundle({ receipt, runDir: input.outputDir }),
    /compiled ai_insights\.json does not match the reconstructed value/,
  )
})

test('bundle verifier rejects rehashed canonical AI tampering', (t) => {
  const input = createCase(t, fixtureFacts(), fixtureAi(), 'tampered-ai')
  const result = writeReport(input)
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const ai = JSON.parse(fs.readFileSync(result.aiInsightsPath, 'utf8'))
  ai.sections[0].text = '有效需求已经出现，建议先检查报价承接质量。'
  fs.writeFileSync(result.aiInsightsPath, `${JSON.stringify(ai, null, 2)}\n`, 'utf8')
  refreshDescriptor(receipt.inputs.aiInsights, result.aiInsightsPath)
  assert.throws(
    () => verifyReportBundle({ receipt, runDir: input.outputDir }),
    /report\.html does not match the canonical renderer output/,
  )
})

test('bundle verifier rejects rehashed facts tampering', (t) => {
  const input = createCase(t, fixtureFacts(), fixtureAi(), 'tampered-facts')
  const result = writeReport(input)
  const receipt = JSON.parse(fs.readFileSync(result.receiptPath, 'utf8'))
  const facts = JSON.parse(fs.readFileSync(input.factsFile, 'utf8'))
  facts.totals.total_messages += 1
  fs.writeFileSync(input.factsFile, `${JSON.stringify(facts, null, 2)}\n`, 'utf8')
  refreshDescriptor(receipt.inputs.facts, input.factsFile)
  receipt.factsSha256 = receipt.inputs.facts.sha256
  assert.throws(
    () => verifyReportBundle({ receipt, runDir: input.outputDir }),
    /report_data\.json does not match the canonical renderer output/,
  )
})

test('CLI emits report handoff paths and AI enhancement status as JSON', (t) => {
  const input = createCase(t, fixtureFacts(), fixtureAi(), 'cli-case')
  const completed = spawnSync(process.execPath, [
    SCRIPT_PATH,
    '--facts', input.factsFile,
    '--ai', input.aiFile,
    '--output-dir', input.outputDir,
    '--run-id', input.runId,
  ], { encoding: 'utf8' })

  assert.equal(completed.status, 0, completed.stderr)
  assert.deepEqual(JSON.parse(completed.stdout), {
    status: 'success',
    ai_enhancement: 'complete',
    accepted: 1,
    rejected: 0,
    receipt_file: path.join(input.outputDir, 'delivery_receipt.json'),
    html_file: path.join(input.outputDir, 'report.html'),
  })
})

test('CLI supports --ai-prose keyed copy', (t) => {
  const facts = fixtureFacts()
  const input = createCase(t, facts, null, 'cli-ai-prose')
  const { plan, prose } = fixtureAiProse(facts)
  const proseFile = writeJson(input.root, 'ai_prose_input.json', prose)
  const completed = spawnSync(process.execPath, [
    SCRIPT_PATH,
    '--facts', input.factsFile,
    '--ai-prose', proseFile,
    '--output-dir', input.outputDir,
    '--run-id', input.runId,
  ], { encoding: 'utf8' })

  assert.equal(completed.status, 0, completed.stderr)
  assert.deepEqual(JSON.parse(completed.stdout), {
    status: 'success',
    ai_enhancement: 'complete',
    accepted: plan.items.length,
    rejected: 0,
    receipt_file: path.join(input.outputDir, 'delivery_receipt.json'),
    html_file: path.join(input.outputDir, 'report.html'),
  })
})

test('CLI --help documents --ai-prose and legacy --ai without requiring other arguments', () => {
  const completed = spawnSync(process.execPath, [SCRIPT_PATH, '--help'], { encoding: 'utf8' })

  assert.equal(completed.status, 0, completed.stderr)
  assert.equal(completed.stderr, '')
  assert.match(completed.stdout, /^Usage: store-analysis-report\.js/m)
  assert.match(completed.stdout, /--ai-prose <ai_prose\.json>/)
  assert.match(completed.stdout, /--ai <legacy_ai_insights\.json>/)
})

test('renderer validator rejects placeholders, scripts, and external resources', () => {
  const unsafe = '<!-- renderer:x --><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"><script src="https://bad.invalid/x.js"></script>{{missing}}'
  const validation = validateRenderedHtml(unsafe)
  assert.equal(validation.safeToPresent, false)
  assert.deepEqual(validation.unresolvedPlaceholders, ['{{missing}}'])
  assert.deepEqual(validation.externalResources, ['https://bad.invalid/x.js'])
})
