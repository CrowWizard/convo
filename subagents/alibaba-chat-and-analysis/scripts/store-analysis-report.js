'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const FACTS_SCHEMA = 'chat-analysis-store-facts/v1'
const REPORT_DATA_SCHEMA = 'chat-analysis-report-data/v1'
const AI_SCHEMA = 'chat-analysis-ai-insights/v1'
const INSIGHT_PLAN_SCHEMA = 'chat-analysis-insight-plan/v1'
const AI_PROSE_SCHEMA = 'chat-analysis-ai-prose/v1'
const RECEIPT_SCHEMA = 'chat-analysis-report-delivery/v1'
const PROFILE = 'store-analysis'
const DELIVERY_MODE = 'artifact_report'
const MAX_VISIBLE_COVERAGE_WARNINGS = 20
const RENDERER_ID = 'chat-analysis-store-report'
const RENDERER_VERSION = '1.2.0'
const TEMPLATE_HASH = sha256(Buffer.from(
  `${RENDERER_ID}@${RENDERER_VERSION}:fixed-html-template:v3`,
  'utf8',
))
const RENDERER_MARKER = `renderer:${RENDERER_ID}@${RENDERER_VERSION} template:${TEMPLATE_HASH}`

const SLOT_RULES = Object.freeze({
  executive_narrative: { maxItems: 1, kinds: ['observation', 'inference'] },
  customer_insights: { maxItems: 12, kinds: ['observation', 'inference'] },
  market_product_analysis: { maxItems: 4, kinds: ['observation', 'inference'] },
  root_cause_hypotheses: { maxItems: 6, kinds: ['hypothesis'] },
  risks_limitations: { maxItems: 4, kinds: ['risk'] },
  recommendations: { maxItems: 8, kinds: ['recommendation'] },
})
const CONFIDENCE_LEVELS = new Set(['high', 'medium', 'low'])
const RECOMMENDED_ACTION_LABELS = Object.freeze({
  'Recover manually and answer the blocked request with concrete media or status.': '人工介入恢复沟通，并针对受阻诉求提供明确素材或处理进度。',
  'Confirm supported payment method and provide the next order step.': '确认可支持的付款方式，并说明下一步下单流程。',
  'Provide a concrete quote.': '提供包含价格、起订量、运费和交期的完整报价。',
  'Provide a concrete quote including product price, MOQ, shipping, and delivery time.': '提供完整报价，包含产品价格、起订量、运费和交期。',
  'Send real photos/video or explain exact availability time.': '发送实拍图片或视频；暂时无法提供时，说明明确可提供时间。',
  'Share the relevant catalog or curated product options.': '提供相关产品目录或精选产品方案。',
  'Follow up with a specific product recommendation and one clear next question.': '基于具体产品主动跟进，并提出一个明确的需求确认问题。',
})
const AI_SECTION_KEYS = new Set([
  'id',
  'slot',
  'kind',
  'title',
  'text',
  'fact_refs',
  'evidence_refs',
  'confidence',
  'subject_ref',
  'validation_plan',
])

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function requireObject(value, label) {
  if (!isObject(value)) throw new Error(`${label} must be an object`)
  return value
}

function requireArray(value, label) {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`)
  return value
}

function requireString(value, label, { allowEmpty = false, max = 2000 } = {}) {
  if (typeof value !== 'string') throw new Error(`${label} must be a string`)
  const normalized = value.replace(/\r\n?/g, '\n').trim()
  if (!allowEmpty && !normalized) throw new Error(`${label} must not be empty`)
  if (normalized.length > max) throw new Error(`${label} exceeds ${max} characters`)
  return normalized
}

function requireNonNegativeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer`)
  }
  return value
}

function requireFiniteNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number`)
  }
  return value
}

function readJsonFile(filePath, label) {
  const resolved = path.resolve(filePath)
  const stat = fs.statSync(resolved)
  if (!stat.isFile()) throw new Error(`${label} must be a regular file`)
  const bytes = fs.readFileSync(resolved)
  let value
  try {
    value = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error.message}`)
  }
  return { bytes, path: resolved, value }
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

function collectSensitiveValues(facts) {
  const values = new Set()
  const add = (value) => {
    if (typeof value === 'string' && value.trim().length >= 4) values.add(value.trim())
  }
  const sources = isObject(facts.sources) ? facts.sources : {}
  for (const value of Object.values(sources)) add(value)
  add(facts.analysis_request_id)
  const accountScope = isObject(facts.account_scope) ? facts.account_scope : {}
  for (const value of Array.isArray(accountScope.accounts) ? accountScope.accounts : []) add(value)
  for (const value of Array.isArray(accountScope.succeeded_accounts) ? accountScope.succeeded_accounts : []) add(value)
  // Defense in depth for legacy facts whose coverage warnings may still embed
  // raw conversation IDs instead of the current count-only warning text.
  const coverage = isObject(facts.coverage) ? facts.coverage : {}
  for (const value of Array.isArray(coverage.unmatched_message_conversation_ids)
    ? coverage.unmatched_message_conversation_ids
    : []) add(value)
  for (const value of Array.isArray(coverage.ambiguous_message_conversation_ids)
    ? coverage.ambiguous_message_conversation_ids
    : []) add(value)
  return [...values].sort((a, b) => b.length - a.length)
}

function sanitizePublicText(value, sensitiveValues, max = 2000) {
  let output = String(value == null ? '' : value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
  for (const sensitive of sensitiveValues) output = output.split(sensitive).join('[REDACTED]')
  output = output
    .replace(/\bconversationId\s*[:=]?\s*[A-Za-z0-9][A-Za-z0-9._:-]*/gi, 'conversationId [REDACTED_ID]')
    .replace(/sha256:[a-f0-9]{64}/gi, '[REDACTED_TOKEN]')
    .replace(/\b\d{13,20}\b/g, '[REDACTED_ID]')
    .replace(/file:\/\/\/[^\s"'<>]+/gi, '[REDACTED_PATH]')
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[REDACTED_URL]')
    .replace(/\/(?:Users|private|var|tmp|home|workspace|opt)\/[^\s"'<>]*/g, '[REDACTED_PATH]')
    .replace(/\b[A-Za-z]:\\[^\s"'<>]*/g, '[REDACTED_PATH]')
    .replace(/\bready\/[^\s"'<>]*/g, '[REDACTED_PATH]')
  return output.slice(0, max)
}

function validateFacts(facts) {
  requireObject(facts, 'analysis_facts.json')
  if (facts.schema_version !== FACTS_SCHEMA) {
    throw new Error(`analysis_facts.json schema_version must be ${FACTS_SCHEMA}`)
  }
  const dateRange = requireObject(facts.date_range, 'facts.date_range')
  for (const field of ['start_date', 'end_date', 'timezone']) {
    requireString(dateRange[field], `facts.date_range.${field}`, { allowEmpty: field !== 'timezone', max: 80 })
  }
  const coverage = requireObject(facts.coverage, 'facts.coverage')
  if (!['complete', 'partial'].includes(coverage.status)) {
    throw new Error('facts.coverage.status must be complete or partial')
  }
  requireArray(coverage.warnings, 'facts.coverage.warnings')
  const totals = requireObject(facts.totals, 'facts.totals')
  for (const field of [
    'total_input_conversations',
    'total_conversations',
    'total_conversations_with_messages',
    'total_messages',
    'failed_parts',
  ]) requireNonNegativeInteger(totals[field], `facts.totals.${field}`)
  requireArray(facts.country_distribution_all_conversations, 'facts.country_distribution_all_conversations')
  requireArray(facts.country_distribution_with_messages, 'facts.country_distribution_with_messages')
  requireObject(facts.message_signals, 'facts.message_signals')
  requireArray(facts.product_signals, 'facts.product_signals')
  requireArray(facts.buyer_priority_signals, 'facts.buyer_priority_signals')
  requireArray(facts.top_unread_contacts, 'facts.top_unread_contacts')
}

function safeDisplayString(value, label, sensitiveValues, max = 240) {
  const text = requireString(value, label, { allowEmpty: true, max: Math.max(max * 4, 1000) })
  return sanitizePublicText(text, sensitiveValues, max) || 'UNKNOWN'
}

function localizedLevel(value) {
  const normalized = String(value == null ? '' : value).trim().toLowerCase()
  if (normalized === 'high') return '高'
  if (normalized === 'medium') return '中'
  if (normalized === 'low') return '低'
  return normalized && normalized !== 'unknown' ? String(value).trim() : '未知'
}

function deriveReportScope(facts) {
  const rawScope = facts.scope
  const normalized = typeof rawScope === 'string' ? rawScope.trim().toLowerCase() : ''
  const explicit = isObject(rawScope)
    ? String(rawScope.mode || rawScope.type || rawScope.scope || '').trim().toLowerCase()
    : normalized
  const accountScope = isObject(facts.account_scope) ? facts.account_scope : {}
  const totalAccounts = Number.isSafeInteger(accountScope.total_accounts) && accountScope.total_accounts >= 0
    ? accountScope.total_accounts
    : 0
  if (['all', 'all-store', 'all_store', 'store', 'shop'].includes(explicit)) {
    return { kind: 'all-store', label: '全店铺', accountCount: totalAccounts }
  }
  if (['self', 'current', 'current-account', 'current_account'].includes(explicit)) {
    return { kind: 'current', label: '当前账号', accountCount: totalAccounts || 1 }
  }
  if (['selected', 'selected-accounts', 'selected_accounts', 'members'].includes(explicit)) {
    return { kind: 'selected', label: '已选账号', accountCount: totalAccounts }
  }
  if (isObject(rawScope) && Array.isArray(rawScope.accountIds)) {
    if (rawScope.accountIds.length === 1) return { kind: 'selected', label: '本次选定账号', accountCount: 1 }
    if (rawScope.accountIds.length > 1) return { kind: 'selected', label: '已选账号', accountCount: rawScope.accountIds.length }
  }
  return { kind: 'unknown', label: '范围未标明', accountCount: totalAccounts }
}

function optionalOpaqueSubjectKey(row, label) {
  if (!Object.hasOwn(row, 'subjectKey') || row.subjectKey === '') return ''
  const value = requireString(row.subjectKey, `${label}.subjectKey`, { max: 64 })
  if (!/^[a-f0-9]{24}$/.test(value)) throw new Error(`${label}.subjectKey is invalid`)
  return value
}

function buildReportData(facts, { runId, createdAt }) {
  validateFacts(facts)
  const sensitive = collectSensitiveValues(facts)
  const coverage = facts.coverage
  const sanitizedWarnings = coverage.warnings.map((warning, index) => (
    sanitizePublicText(requireString(warning, `facts.coverage.warnings[${index}]`, { max: 1000 }), sensitive, 500)
  ))
  const allWarnings = [...new Set(sanitizedWarnings)]
  const visibleWarnings = allWarnings.slice(0, MAX_VISIBLE_COVERAGE_WARNINGS)
  const totalMetricDefinitions = [
    ['totalConversations', '总会话', 'total_conversations'],
    ['conversationsWithMessages', '有消息会话', 'total_conversations_with_messages'],
    ['totalMessages', '消息总数', 'total_messages'],
    ['conversationsWithoutMessages', '无消息会话', null],
  ]
  const metrics = totalMetricDefinitions.map(([key, label, source]) => ({
    ref: `fact.totals.${key}`,
    label,
    value: source
      ? requireNonNegativeInteger(facts.totals[source], `facts.totals.${source}`)
      : requireNonNegativeInteger(Number(coverage.conversations_without_messages || 0), 'facts.coverage.conversations_without_messages'),
  }))
  for (const metric of metrics) metric.display = `${metric.label}：${metric.value}`

  const mapCountryRows = (rows, group) => rows.map((row, index) => {
    requireObject(row, `facts.country_distribution_${group}[${index}]`)
    const item = {
      ref: `fact.country.${group}.${index}`,
      subjectRef: `subject.country.${group}.${index}`,
      country: safeDisplayString(row.country, `country[${index}].country`, sensitive, 80),
      conversations: requireNonNegativeInteger(row.conversations, `country[${index}].conversations`),
      buyers: requireNonNegativeInteger(row.buyers, `country[${index}].buyers`),
    }
    item.display = `${item.country}：${item.conversations} 个会话，${item.buyers} 位买家`
    return item
  })

  const signalDefinitions = [
    ['buyerAskedPhotoVideo', '买家询问图片或视频', 'buyer_asked_photo_video_conversations', 'buyer_asked_photo_video_pct_of_message_conversations'],
    ['sellerMentionedManager', '卖家提及经理协同', 'seller_mentioned_manager_conversations', 'seller_mentioned_manager_pct_of_message_conversations'],
    ['bothPhotoVideoAndManager', '图片/视频诉求且发生经理协同', 'both_photo_video_and_manager_conversations', 'both_photo_video_and_manager_pct_of_message_conversations'],
  ]
  const messageSignals = signalDefinitions.map(([key, label, valueField, pctField]) => {
    const item = {
      ref: `fact.messageSignals.${key}`,
      label,
      conversations: requireNonNegativeInteger(facts.message_signals[valueField], `facts.message_signals.${valueField}`),
      percent: requireFiniteNumber(facts.message_signals[pctField], `facts.message_signals.${pctField}`),
    }
    item.display = `${item.label}：${item.conversations} 个会话（${item.percent}%）`
    return item
  })

  const products = facts.product_signals.slice(0, 10).map((row, index) => {
    requireObject(row, `facts.product_signals[${index}]`)
    const item = {
      ref: `fact.product.${index}`,
      subjectRef: `subject.product.${index}`,
      productName: safeDisplayString(row.product_name, `product[${index}].product_name`, sensitive, 180),
      conversationMentions: requireNonNegativeInteger(row.conversation_mentions, `product[${index}].conversation_mentions`),
      messageMentions: requireNonNegativeInteger(row.message_mentions, `product[${index}].message_mentions`),
      buyerMessageMentions: requireNonNegativeInteger(row.buyer_message_mentions, `product[${index}].buyer_message_mentions`),
      uniqueBuyers: requireNonNegativeInteger(row.unique_buyers, `product[${index}].unique_buyers`),
      countries: requireArray(row.countries, `product[${index}].countries`).slice(0, 12).map((country, countryIndex) => (
        safeDisplayString(country, `product[${index}].countries[${countryIndex}]`, sensitive, 80)
      )),
    }
    item.display = `${item.productName}：${item.conversationMentions} 个会话，${item.uniqueBuyers} 位买家`
    return item
  })

  const evidence = []
  const buyerSubjectByKey = new Map()
  const buyers = facts.buyer_priority_signals.slice(0, 12).map((row, index) => {
    requireObject(row, `facts.buyer_priority_signals[${index}]`)
    const evidenceText = safeDisplayString(row.evidenceBuyerMessage || '', `buyer[${index}].evidenceBuyerMessage`, sensitive, 400)
    const evidenceRef = evidenceText !== 'UNKNOWN' ? `evidence.buyer.${index}` : ''
    const subjectKey = optionalOpaqueSubjectKey(row, `facts.buyer_priority_signals[${index}]`)
    let subjectRef = subjectKey ? buyerSubjectByKey.get(subjectKey) : ''
    if (!subjectRef) {
      subjectRef = `subject.buyer.${index}`
      if (subjectKey) buyerSubjectByKey.set(subjectKey, subjectRef)
    }
    if (evidenceRef) {
      evidence.push({
        ref: evidenceRef,
        subjectRef,
        text: evidenceText,
        time: safeDisplayString(row.evidenceBuyerTime || '', `buyer[${index}].evidenceBuyerTime`, sensitive, 80),
      })
    }
    const item = {
      ref: `fact.buyer.${index}`,
      subjectRef,
      contactName: safeDisplayString(row.contactName, `buyer[${index}].contactName`, sensitive, 120),
      country: safeDisplayString(row.country, `buyer[${index}].country`, sensitive, 80),
      contactLevel: safeDisplayString(row.contactLevel || 'UNKNOWN', `buyer[${index}].contactLevel`, sensitive, 80),
      priority: safeDisplayString(row.priority, `buyer[${index}].priority`, sensitive, 20),
      intent: safeDisplayString(row.intent, `buyer[${index}].intent`, sensitive, 20),
      priorityScore: requireNonNegativeInteger(row.priorityScore, `buyer[${index}].priorityScore`),
      merchantUnreadMessages: requireNonNegativeInteger(row.merchantUnreadMessageCount, `buyer[${index}].merchantUnreadMessageCount`),
      signals: requireArray(row.signals, `buyer[${index}].signals`).slice(0, 12).map((signal, signalIndex) => (
        safeDisplayString(signal, `buyer[${index}].signals[${signalIndex}]`, sensitive, 80)
      )),
      products: requireArray(row.products, `buyer[${index}].products`).slice(0, 3).map((product, productIndex) => (
        safeDisplayString(product, `buyer[${index}].products[${productIndex}]`, sensitive, 160)
      )),
      evidenceRef,
      recommendedAction: safeDisplayString(row.recommendedAction || '', `buyer[${index}].recommendedAction`, sensitive, 360),
    }
    item.display = `${item.contactName}：${localizedLevel(item.priority)}优先级，${item.merchantUnreadMessages} 条商家未读`
    return item
  })

  const unreadContacts = facts.top_unread_contacts.slice(0, 10).map((row, index) => {
    requireObject(row, `facts.top_unread_contacts[${index}]`)
    const subjectKey = optionalOpaqueSubjectKey(row, `facts.top_unread_contacts[${index}]`)
    const item = {
      ref: `fact.unread.${index}`,
      subjectRef: (subjectKey && buyerSubjectByKey.get(subjectKey)) || `subject.unread.${index}`,
      contactName: safeDisplayString(row.contactName, `unread[${index}].contactName`, sensitive, 120),
      country: safeDisplayString(row.country, `unread[${index}].country`, sensitive, 80),
      contactLevel: safeDisplayString(row.contactLevel || 'UNKNOWN', `unread[${index}].contactLevel`, sensitive, 80),
      merchantUnreadMessages: requireNonNegativeInteger(row.merchantUnreadMessageCount, `unread[${index}].merchantUnreadMessageCount`),
    }
    item.display = `${item.contactName}：${item.merchantUnreadMessages} 条商家未读`
    return item
  })

  const countriesAll = mapCountryRows(facts.country_distribution_all_conversations, 'all')
  const countriesWithMessages = mapCountryRows(facts.country_distribution_with_messages, 'withMessages')
  const factCatalog = [
    ...metrics,
    ...countriesAll,
    ...countriesWithMessages,
    ...messageSignals,
    ...products,
    ...buyers,
    ...unreadContacts,
  ].map((item) => ({
    ref: item.ref,
    label: item.label || item.productName || item.contactName || item.country,
    display: item.display,
    ...(item.subjectRef ? { subject_ref: item.subjectRef } : {}),
  }))
  const subjectRefCandidates = [
    ...countriesAll,
    ...countriesWithMessages,
    ...products,
    ...buyers,
    ...unreadContacts,
  ].map((item) => ({
    ref: item.subjectRef,
    label: item.productName || item.contactName || item.country,
  }))
  const subjectRefs = [...new Map(subjectRefCandidates.map((item) => [item.ref, item])).values()]
  const evidenceCatalog = evidence.map(({ ref, subjectRef }) => ({ ref, subject_ref: subjectRef }))
  const subjectBundles = subjectRefs.map((subject) => ({
    subject_ref: subject.ref,
    subject_kind: subject.ref.split('.')[1] || 'unknown',
    fact_refs: factCatalog
      .filter((item) => item.subject_ref === subject.ref)
      .map((item) => item.ref),
    evidence_refs: evidenceCatalog
      .filter((item) => item.subject_ref === subject.ref)
      .map((item) => item.ref),
  }))

  return {
    schemaVersion: REPORT_DATA_SCHEMA,
    profile: PROFILE,
    runId,
    createdAt,
    scope: deriveReportScope(facts),
    dateRange: {
      startDate: sanitizePublicText(facts.date_range.start_date, sensitive, 40),
      endDate: sanitizePublicText(facts.date_range.end_date, sensitive, 40),
      timezone: sanitizePublicText(facts.date_range.timezone, sensitive, 80),
    },
    coverage: {
      status: coverage.status,
      partial: coverage.status !== 'complete' || coverage.partial === true,
      conversationsWithoutMessages: requireNonNegativeInteger(Number(coverage.conversations_without_messages || 0), 'facts.coverage.conversations_without_messages'),
      sourceFailureCount: requireNonNegativeInteger(Number(coverage.source_failure_count || 0), 'facts.coverage.source_failure_count'),
      sourceWarningCount: requireNonNegativeInteger(Number(coverage.source_warning_count || 0), 'facts.coverage.source_warning_count'),
      failedAccounts: requireNonNegativeInteger(Number(isObject(facts.account_scope) && facts.account_scope.failed_accounts || 0), 'facts.account_scope.failed_accounts'),
      failedParts: requireNonNegativeInteger(facts.totals.failed_parts, 'facts.totals.failed_parts'),
      warningInputCount: sanitizedWarnings.length,
      warningCount: allWarnings.length,
      warningOmittedCount: allWarnings.length - visibleWarnings.length,
      warningsSha256: sha256(canonicalJsonBytes(allWarnings)),
      warnings: visibleWarnings,
    },
    metrics,
    countries: { all: countriesAll, withMessages: countriesWithMessages },
    messageSignals,
    products,
    buyers,
    unreadContacts,
    evidence,
    aiContract: {
      schemaVersion: AI_SCHEMA,
      inputMode: 'plan_bound_prose',
      proseSchemaVersion: AI_PROSE_SCHEMA,
      structureOwner: 'renderer',
      number_policy: 'renderer_only',
      slots: Object.entries(SLOT_RULES).map(([id, rule]) => ({ id, max_items: rule.maxItems, kinds: rule.kinds })),
      fact_refs: factCatalog,
      evidence_refs: evidenceCatalog,
      subject_refs: subjectRefs,
      subject_bundles: subjectBundles,
      section_policy: {
        object_owner_match: 'exact_subject_ref',
        customer_insights_subject_kind: 'buyer',
        customer_insights_requires_owned_evidence: true,
        validation_plan_required_kinds: ['hypothesis', 'inference'],
        validation_plan_allowed_kinds: ['hypothesis', 'inference', 'recommendation'],
      },
      text_policy: {
        format: 'plain_text',
        numeric_literals: 'forbidden',
        precise_written_quantities: 'allowed',
        entity_labels: 'renderer_preferred',
        unresolved_placeholders: 'forbidden',
      },
    },
  }
}

function buildInsightPlan(reportData) {
  requireObject(reportData, 'reportData')
  if (reportData.schemaVersion !== REPORT_DATA_SCHEMA) {
    throw new Error(`reportData schemaVersion must be ${REPORT_DATA_SCHEMA}`)
  }
  const items = []
  const add = ({
    id,
    slot,
    kind,
    subjectRef = null,
    factRefs = [],
    evidenceRefs = [],
    confidence,
    validationPlanRequired = false,
    prompt,
  }) => {
    items.push({
      id,
      slot,
      kind,
      subject_ref: subjectRef,
      fact_refs: [...new Set(factRefs)],
      evidence_refs: [...new Set(evidenceRefs)],
      confidence,
      validation_plan_required: validationPlanRequired,
      prompt,
    })
  }

  const totalFacts = reportData.metrics.slice(0, 3).map((item) => item.ref)
  if (totalFacts.length) {
    add({
      id: 'overall_assessment',
      slot: 'executive_narrative',
      kind: 'inference',
      factRefs: totalFacts,
      confidence: 'medium',
      validationPlanRequired: true,
      prompt: '概括本次询盘的总体经营含义、当前机会和最优先动作。不要复述精确数字、主体名称或使用占位符。',
    })
  }

  reportData.buyers
    .filter((buyer) => buyer.evidenceRef)
    .slice(0, 4)
    .forEach((buyer, index) => add({
      id: `buyer_insight_${index + 1}`,
      slot: 'customer_insights',
      kind: 'inference',
      subjectRef: buyer.subjectRef,
      factRefs: [buyer.ref],
      evidenceRefs: [buyer.evidenceRef],
      confidence: buyer.intent === 'high' ? 'high' : 'medium',
      validationPlanRequired: true,
      prompt: '解释该买家的采购意向、尚待确认的信息和合适的跟进方向。不要复述买家名称、精确数字或使用占位符。',
    }))

  reportData.products.slice(0, 2).forEach((product, index) => add({
    id: `product_insight_${index + 1}`,
    slot: 'market_product_analysis',
    kind: 'observation',
    subjectRef: product.subjectRef,
    factRefs: [product.ref],
    confidence: 'high',
    prompt: '解释该产品信号可能反映的需求方向，并指出适合继续观察的维度。不要复述产品名称、精确数字或使用占位符。',
  }))

  const market = reportData.countries.withMessages[0] || reportData.countries.all[0]
  if (market) {
    add({
      id: 'primary_market',
      slot: 'market_product_analysis',
      kind: 'observation',
      subjectRef: market.subjectRef,
      factRefs: [market.ref],
      confidence: 'high',
      prompt: '解释主要市场信号对接待时段、报价或素材准备的意义。不要复述市场名称、精确数字或使用占位符。',
    })
  }

  const unread = reportData.unreadContacts.find((item) => item.merchantUnreadMessages > 0)
  if (unread) {
    const ownedEvidence = reportData.evidence.find((item) => item.subjectRef === unread.subjectRef)
    add({
      id: 'unread_root_cause',
      slot: 'root_cause_hypotheses',
      kind: 'hypothesis',
      subjectRef: unread.subjectRef,
      factRefs: [unread.ref],
      evidenceRefs: ownedEvidence ? [ownedEvidence.ref] : [],
      confidence: 'low',
      validationPlanRequired: true,
      prompt: '提出一条关于未读积压形成原因的可验证假设，清楚区分事实与推断。不要复述主体名称、精确数字或使用占位符。',
    })
    add({
      id: 'unread_risk',
      slot: 'risks_limitations',
      kind: 'risk',
      subjectRef: unread.subjectRef,
      factRefs: [unread.ref],
      evidenceRefs: ownedEvidence ? [ownedEvidence.ref] : [],
      confidence: 'high',
      prompt: '说明未读积压可能带来的跟进风险，同时避免把未读直接等同于采购意向。不要复述主体名称、精确数字或使用占位符。',
    })
  }

  const followUpBuyer = reportData.buyers.find((buyer) => buyer.evidenceRef) || reportData.buyers[0]
  if (followUpBuyer) {
    add({
      id: 'priority_follow_up',
      slot: 'recommendations',
      kind: 'recommendation',
      subjectRef: followUpBuyer.subjectRef,
      factRefs: [followUpBuyer.ref],
      evidenceRefs: followUpBuyer.evidenceRef ? [followUpBuyer.evidenceRef] : [],
      confidence: 'high',
      prompt: '给出一条可立即执行的跟进建议，聚焦报价、需求确认或下一步承诺。不要复述主体名称、精确数字或使用占位符。',
    })
  }

  const mediaSignal = reportData.messageSignals.find((item) => item.ref === 'fact.messageSignals.buyerAskedPhotoVideo')
  if (mediaSignal && mediaSignal.conversations > 0) {
    add({
      id: 'media_readiness',
      slot: 'recommendations',
      kind: 'recommendation',
      factRefs: [mediaSignal.ref],
      confidence: 'high',
      prompt: '给出一条关于实拍图片、视频或产品素材准备的运营建议。不要复述精确数字或使用占位符。',
    })
  }

  return {
    schemaVersion: INSIGHT_PLAN_SCHEMA,
    items,
  }
}

function validatePlainAiText(value, label, max, sensitiveValues) {
  const text = requireString(value, label, { max })
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) throw new Error(`${label} contains control characters`)
  if (/<\/?[a-z][^>]*>/i.test(text) || /```|!\[[^\]]*\]\(|\[[^\]]+\]\([^)]+\)/.test(text)) {
    throw new Error(`${label} must be plain text without HTML or Markdown links`)
  }
  if (/https?:\/\/|file:\/\/|\/(?:Users|private|var|tmp|home|workspace|opt)\/|\b[A-Za-z]:\\|\bready\//i.test(text)) {
    throw new Error(`${label} must not contain URLs or internal paths`)
  }
  if (/sha256:[a-f0-9]{64}|\b\d{13,20}\b/i.test(text)) throw new Error(`${label} contains a protected token or identifier`)
  if (/[0-9０-９%％]/.test(text)) throw new Error(`${label} must not contain numeric literals or percentages; cite facts and let the renderer insert values`)
  const placeholderPatterns = [
    /\{\s*\}/,
    /\{\{[^{}\n]*\}\}/,
    /\$\{[^{}\n]*\}/,
    /__PLACEHOLDER_[A-Z0-9_]*__/i,
    /\[\[[A-Z][A-Z0-9_]*\]\]/i,
  ]
  if (placeholderPatterns.some((pattern) => pattern.test(text))) {
    throw new Error(`${label} must not contain unresolved placeholders`)
  }
  for (const sensitive of sensitiveValues) {
    if (text.includes(sensitive)) throw new Error(`${label} contains protected source data`)
  }
  return text
}

function validateAiInsightsStrict(ai, reportData, sensitiveValues) {
  requireObject(ai, 'ai_insights.json')
  const rootKeys = Object.keys(ai)
  if (rootKeys.length !== 2 || !rootKeys.includes('schemaVersion') || !rootKeys.includes('sections')) {
    throw new Error('ai_insights.json only supports schemaVersion and sections')
  }
  if (ai.schemaVersion !== AI_SCHEMA) throw new Error(`ai_insights.json schemaVersion must be ${AI_SCHEMA}`)
  const sections = requireArray(ai.sections, 'ai_insights.json sections')
  if (sections.length > 35) throw new Error('ai_insights.json supports at most 35 sections')
  const factDescriptors = new Map(reportData.aiContract.fact_refs.map((item) => [item.ref, item]))
  const evidenceDescriptors = new Map(reportData.aiContract.evidence_refs.map((item) => [item.ref, item]))
  const allowedFacts = new Set(factDescriptors.keys())
  const allowedEvidence = new Set(evidenceDescriptors.keys())
  const subjectLabels = new Map(reportData.aiContract.subject_refs.map((item) => [item.ref, item.label]))
  const allowedSubjects = new Set(subjectLabels.keys())
  const seenIds = new Set()
  const slotCounts = new Map()
  return sections.map((section, index) => {
    requireObject(section, `ai.sections[${index}]`)
    for (const key of Object.keys(section)) {
      if (!AI_SECTION_KEYS.has(key)) throw new Error(`ai.sections[${index}] contains unsupported field ${key}`)
    }
    for (const key of ['id', 'slot', 'kind', 'title', 'text', 'fact_refs', 'evidence_refs', 'confidence']) {
      if (!Object.hasOwn(section, key)) throw new Error(`ai.sections[${index}].${key} is required`)
    }
    const id = requireString(section.id, `ai.sections[${index}].id`, { max: 80 })
    if (!/^[a-z][a-z0-9_-]{0,79}$/.test(id)) throw new Error(`ai.sections[${index}].id has an invalid format`)
    if (seenIds.has(id)) throw new Error(`ai section id ${id} is duplicated`)
    seenIds.add(id)
    const slot = requireString(section.slot, `ai.sections[${index}].slot`, { max: 80 })
    const slotRule = SLOT_RULES[slot]
    if (!slotRule) throw new Error(`ai section ${id} uses unsupported slot ${slot}`)
    const count = (slotCounts.get(slot) || 0) + 1
    if (count > slotRule.maxItems) throw new Error(`ai slot ${slot} exceeds maxItems ${slotRule.maxItems}`)
    slotCounts.set(slot, count)
    const kind = requireString(section.kind, `ai.sections[${index}].kind`, { max: 40 })
    if (!slotRule.kinds.includes(kind)) throw new Error(`ai section ${id} kind ${kind} is not allowed in slot ${slot}`)
    const confidence = requireString(section.confidence, `ai.sections[${index}].confidence`, { max: 20 })
    if (!CONFIDENCE_LEVELS.has(confidence)) throw new Error(`ai section ${id} confidence is invalid`)
    const factRefs = requireArray(section.fact_refs, `ai.sections[${index}].fact_refs`).map((ref, refIndex) => {
      const normalized = requireString(ref, `ai.sections[${index}].fact_refs[${refIndex}]`, { max: 120 })
      if (!allowedFacts.has(normalized)) throw new Error(`ai section ${id} references unknown fact ${normalized}`)
      return normalized
    })
    const evidenceRefs = requireArray(section.evidence_refs, `ai.sections[${index}].evidence_refs`).map((ref, refIndex) => {
      const normalized = requireString(ref, `ai.sections[${index}].evidence_refs[${refIndex}]`, { max: 120 })
      if (!allowedEvidence.has(normalized)) throw new Error(`ai section ${id} references unknown evidence ${normalized}`)
      return normalized
    })
    if (factRefs.length + evidenceRefs.length === 0) throw new Error(`ai section ${id} must cite at least one fact or evidence ref`)
    const subjectRef = Object.hasOwn(section, 'subject_ref')
      ? requireString(section.subject_ref, `ai.sections[${index}].subject_ref`, { max: 120 })
      : ''
    if (subjectRef && !allowedSubjects.has(subjectRef)) throw new Error(`ai section ${id} references unknown subject ${subjectRef}`)
    for (const evidenceRef of evidenceRefs) {
      const evidenceItem = reportData.evidence.find((item) => item.ref === evidenceRef)
      if (subjectRef && evidenceItem && evidenceItem.subjectRef !== subjectRef) {
        throw new Error(`ai section ${id} evidence ${evidenceRef} does not belong to ${subjectRef}`)
      }
    }
    if (slot === 'customer_insights' && (!subjectRef || !subjectRef.startsWith('subject.buyer.'))) {
      throw new Error(`ai customer insight ${id} requires a buyer subject_ref`)
    }
    if (subjectRef) {
      let ownedReferenceCount = 0
      for (const factRef of factRefs) {
        const owner = factDescriptors.get(factRef).subject_ref || ''
        if (owner && owner !== subjectRef) {
          throw new Error(`ai section ${id} fact ${factRef} belongs to ${owner}, not ${subjectRef}`)
        }
        if (owner === subjectRef) ownedReferenceCount += 1
      }
      for (const evidenceRef of evidenceRefs) {
        const owner = evidenceDescriptors.get(evidenceRef).subject_ref || ''
        if (owner && owner !== subjectRef) {
          throw new Error(`ai section ${id} evidence ${evidenceRef} belongs to ${owner}, not ${subjectRef}`)
        }
        if (owner === subjectRef) ownedReferenceCount += 1
      }
      if (ownedReferenceCount === 0) {
        throw new Error(`ai section ${id} must cite at least one fact or evidence owned by ${subjectRef}`)
      }
      if (slot === 'customer_insights' && !evidenceRefs.some((ref) => (
        evidenceDescriptors.get(ref).subject_ref === subjectRef
      ))) {
        throw new Error(`ai customer insight ${id} requires at least one evidence_ref owned by ${subjectRef}`)
      }
    }
    const validationPlan = Object.hasOwn(section, 'validation_plan')
      ? validatePlainAiText(section.validation_plan, `ai.sections[${index}].validation_plan`, 800, sensitiveValues)
      : ''
    if (['hypothesis', 'inference'].includes(kind) && !validationPlan) {
      throw new Error(`ai ${kind} ${id} requires validation_plan`)
    }
    if (validationPlan && !['hypothesis', 'inference', 'recommendation'].includes(kind)) {
      throw new Error(`ai section ${id} validation_plan is only allowed for hypotheses, inferences, or recommendations`)
    }
    const title = validatePlainAiText(section.title, `ai.sections[${index}].title`, 140, sensitiveValues)
    const text = validatePlainAiText(section.text, `ai.sections[${index}].text`, 2400, sensitiveValues)
    return {
      id,
      slot,
      kind,
      title,
      text,
      factRefs: [...new Set(factRefs)],
      evidenceRefs: [...new Set(evidenceRefs)],
      confidence,
      ...(subjectRef ? { subjectRef } : {}),
      ...(validationPlan ? { validationPlan } : {}),
    }
  })
}

function validateAiInsights(ai, reportData, sensitiveValues) {
  return validateAiInsightsStrict(ai, reportData, sensitiveValues)
}

function rejectionFromError(id, error, fallbackCode = 'invalid_item') {
  const message = error instanceof Error ? error.message : String(error)
  let code = fallbackCode
  let field = ''
  if (/schemaVersion|schema_version/.test(message)) code = 'invalid_schema'
  else if (/unknown fact|unknown evidence|unknown subject|does not belong|belongs to|owned by/.test(message)) code = 'invalid_reference'
  else if (/numeric literals|percentages/.test(message)) code = 'numeric_literal'
  else if (/placeholder/.test(message)) code = 'unresolved_placeholder'
  else if (/HTML|Markdown|URL|internal path|control character|protected/.test(message)) code = 'unsafe_text'
  else if (/validation_plan/.test(message)) code = 'invalid_validation_plan'
  else if (/title/.test(message)) code = 'invalid_title'
  else if (/\.text| text /.test(message)) code = 'invalid_text'
  else if (/duplicated/.test(message)) code = 'duplicate_id'
  else if (/maxItems|at most/.test(message)) code = 'limit_exceeded'
  else if (/unsupported field|only supports/.test(message)) code = 'unsupported_field'
  if (/validation_plan/.test(message)) field = 'validation_plan'
  else if (/title/.test(message)) field = 'title'
  else if (/\.text| text /.test(message)) field = 'text'
  else if (/fact/.test(message)) field = 'fact_refs'
  else if (/evidence/.test(message)) field = 'evidence_refs'
  else if (/subject/.test(message)) field = 'subject_ref'
  return { id, code, ...(field ? { field } : {}) }
}

function safeRejectedId(value, index) {
  if (typeof value === 'string' && /^[a-z][a-z0-9_-]{0,79}$/.test(value)) return value
  return `section_${index + 1}`
}

function salvageLegacyAiInsights(ai, reportData, sensitiveValues) {
  const rejected = []
  const insights = []
  if (!isObject(ai) || ai.schemaVersion !== AI_SCHEMA || !Array.isArray(ai.sections)) {
    rejected.push({ id: '$document', code: 'invalid_document' })
    return { insights, rejected }
  }
  const seenIds = new Set()
  const slotCounts = new Map()
  for (let index = 0; index < ai.sections.length; index += 1) {
    const raw = ai.sections[index]
    const id = safeRejectedId(isObject(raw) ? raw.id : '', index)
    if (index >= 35) {
      rejected.push({ id, code: 'limit_exceeded' })
      continue
    }
    try {
      const [insight] = validateAiInsightsStrict({ schemaVersion: AI_SCHEMA, sections: [raw] }, reportData, sensitiveValues)
      if (seenIds.has(insight.id)) {
        rejected.push({ id: insight.id, code: 'duplicate_id' })
        continue
      }
      const nextCount = (slotCounts.get(insight.slot) || 0) + 1
      if (nextCount > SLOT_RULES[insight.slot].maxItems) {
        rejected.push({ id: insight.id, code: 'limit_exceeded', field: 'slot' })
        continue
      }
      seenIds.add(insight.id)
      slotCounts.set(insight.slot, nextCount)
      insights.push(insight)
    } catch (error) {
      const indexedError = new Error(String(error && error.message ? error.message : error).replace(/ai\.sections\[0\]/g, `ai.sections[${index}]`))
      rejected.push(rejectionFromError(id, indexedError))
    }
  }
  return { insights, rejected }
}

function compileAiProse(aiProse, insightPlan, sensitiveValues) {
  const insights = []
  const acceptedItems = {}
  const rejected = []
  if (!isObject(aiProse) || aiProse.schemaVersion !== AI_PROSE_SCHEMA || !isObject(aiProse.items)) {
    rejected.push({ id: '$document', code: 'invalid_document' })
    return { insights, document: { schemaVersion: AI_PROSE_SCHEMA, items: acceptedItems, rejected } }
  }
  const planById = new Map(insightPlan.items.map((item) => [item.id, item]))
  const suppliedIds = Object.keys(aiProse.items)
  const unknownIds = suppliedIds.filter((id) => !planById.has(id)).sort()
  for (const id of unknownIds) {
    rejected.push({
      id: /^[a-z][a-z0-9_-]{0,79}$/.test(id) ? id : '$unknown',
      code: 'unknown_plan_id',
    })
  }
  for (const planItem of insightPlan.items) {
    if (!Object.hasOwn(aiProse.items, planItem.id)) continue
    const raw = aiProse.items[planItem.id]
    try {
      requireObject(raw, `ai prose item ${planItem.id}`)
      for (const field of ['title', 'text']) {
        if (!Object.hasOwn(raw, field)) throw new Error(`ai prose item ${planItem.id}.${field} is required`)
      }
      const title = validatePlainAiText(raw.title, `ai prose item ${planItem.id}.title`, 140, sensitiveValues)
      const text = validatePlainAiText(raw.text, `ai prose item ${planItem.id}.text`, 2400, sensitiveValues)
      const validationPlanAllowed = ['hypothesis', 'inference', 'recommendation'].includes(planItem.kind)
      const hasValidationPlan = validationPlanAllowed && Object.hasOwn(raw, 'validation_plan')
      const validationPlan = hasValidationPlan
        ? validatePlainAiText(raw.validation_plan, `ai prose item ${planItem.id}.validation_plan`, 800, sensitiveValues)
        : ''
      if (planItem.validation_plan_required && !validationPlan) {
        throw new Error(`ai prose item ${planItem.id}.validation_plan is required`)
      }
      acceptedItems[planItem.id] = {
        title,
        text,
        ...(validationPlan ? { validation_plan: validationPlan } : {}),
      }
      insights.push({
        id: planItem.id,
        slot: planItem.slot,
        kind: planItem.kind,
        title,
        text,
        factRefs: planItem.fact_refs,
        evidenceRefs: planItem.evidence_refs,
        confidence: planItem.confidence,
        ...(planItem.subject_ref ? { subjectRef: planItem.subject_ref } : {}),
        ...(validationPlan ? { validationPlan } : {}),
      })
    } catch (error) {
      rejected.push(rejectionFromError(planItem.id, error))
    }
  }
  return {
    insights,
    document: {
      schemaVersion: AI_PROSE_SCHEMA,
      items: acceptedItems,
      rejected,
    },
  }
}

function validateCanonicalAiProse(aiProse, insightPlan, sensitiveValues) {
  requireObject(aiProse, 'ai_prose.json')
  const rootKeys = Object.keys(aiProse)
  if (rootKeys.length !== 3 || !rootKeys.includes('schemaVersion') || !rootKeys.includes('items') || !rootKeys.includes('rejected')) {
    throw new Error('ai_prose.json only supports schemaVersion, items, and rejected')
  }
  if (aiProse.schemaVersion !== AI_PROSE_SCHEMA) throw new Error(`ai_prose.json schemaVersion must be ${AI_PROSE_SCHEMA}`)
  requireObject(aiProse.items, 'ai_prose.json items')
  const rejected = requireArray(aiProse.rejected, 'ai_prose.json rejected').map((item, index) => {
    requireObject(item, `ai_prose.json rejected[${index}]`)
    const keys = Object.keys(item)
    if (keys.some((key) => !['id', 'code', 'field'].includes(key))) throw new Error(`ai_prose.json rejected[${index}] contains unsupported fields`)
    const id = requireString(item.id, `ai_prose.json rejected[${index}].id`, { max: 80 })
    const code = requireString(item.code, `ai_prose.json rejected[${index}].code`, { max: 80 })
    const field = Object.hasOwn(item, 'field')
      ? requireString(item.field, `ai_prose.json rejected[${index}].field`, { max: 80 })
      : ''
    if (!/^\$?[a-z][a-z0-9_-]{0,79}$/.test(id)) throw new Error(`ai_prose.json rejected[${index}].id is invalid`)
    if (!/^[a-z][a-z0-9_]{0,79}$/.test(code)) throw new Error(`ai_prose.json rejected[${index}].code is invalid`)
    if (field && !/^[a-z][a-z0-9_]{0,79}$/.test(field)) throw new Error(`ai_prose.json rejected[${index}].field is invalid`)
    return { id, code, ...(field ? { field } : {}) }
  })
  const compiled = compileAiProse({ schemaVersion: AI_PROSE_SCHEMA, items: aiProse.items }, insightPlan, sensitiveValues)
  if (compiled.document.rejected.length) throw new Error('ai_prose.json contains invalid accepted items')
  return { insights: compiled.insights, rejected }
}

function canonicalAiDocument(insights) {
  return {
    schemaVersion: AI_SCHEMA,
    sections: insights.map((item) => ({
      id: item.id,
      slot: item.slot,
      kind: item.kind,
      title: item.title,
      text: item.text,
      fact_refs: item.factRefs,
      evidence_refs: item.evidenceRefs,
      confidence: item.confidence,
      ...(item.subjectRef ? { subject_ref: item.subjectRef } : {}),
      ...(item.validationPlan ? { validation_plan: item.validationPlan } : {}),
    })),
  }
}

function canonicalJsonBytes(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function deriveDeliveryState(reportData, {
  aiRequested,
  acceptedCount,
  rejectedCount,
  expectedCount,
}) {
  const aiInsightsApplied = acceptedCount > 0
  let enhancementStatus = 'not_requested'
  if (aiRequested && acceptedCount === 0) enhancementStatus = 'unavailable'
  else if (aiRequested && (rejectedCount > 0 || acceptedCount < expectedCount)) enhancementStatus = 'partial'
  else if (aiRequested) enhancementStatus = 'complete'
  const warnings = [...reportData.coverage.warnings]
  if (enhancementStatus === 'not_requested') {
    warnings.push('AI enhancement was not requested; this report contains deterministic facts only.')
  } else if (enhancementStatus === 'unavailable') {
    warnings.push('AI enhancement was unavailable; invalid or empty AI content was omitted and deterministic facts remain available.')
  } else if (enhancementStatus === 'partial') {
    warnings.push('AI enhancement was partially applied; invalid or missing items were omitted.')
  }
  return {
    aiInsightsApplied,
    aiEnhancement: {
      status: enhancementStatus,
      acceptedCount,
      rejectedCount,
    },
    status: reportData.coverage.partial || enhancementStatus !== 'complete' ? 'partial' : 'success',
    warnings,
  }
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderTable(headers, rows, { className = '' } = {}) {
  if (!rows.length) return '<p class="empty">暂无数据</p>'
  const tableClass = className ? ` class="${escapeHtml(className)}"` : ''
  return `<div class="table-wrap"><table${tableClass}><thead><tr>${headers.map((item) => `<th${item.wrap ? ' class="cell-wrap"' : ''}>${escapeHtml(item.label)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${headers.map((item) => `<td${item.wrap ? ' class="cell-wrap"' : ''}>${escapeHtml(item.render ? item.render(row) : row[item.key])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}

function displayOrFallback(value, fallback) {
  const normalized = String(value == null ? '' : value).trim()
  return normalized && normalized !== 'UNKNOWN' ? normalized : fallback
}

function renderBuyerEvidence(row, evidenceByRef) {
  const entry = row.evidenceRef ? evidenceByRef.get(row.evidenceRef) : null
  if (!entry) return '暂无可展示买家原话'
  const text = displayOrFallback(entry.text, '暂无可展示买家原话')
  const time = displayOrFallback(entry.time, '')
  return time ? `${time} · ${text}` : text
}

function renderAiEvidence(entry) {
  const text = displayOrFallback(entry && entry.text, '暂无可展示买家原话')
  const time = displayOrFallback(entry && entry.time, '')
  return `<blockquote>${time ? `<time>${escapeHtml(time)}</time><br>` : ''}${escapeHtml(text)}</blockquote>`
}

function renderRecommendedAction(value) {
  const normalized = displayOrFallback(value, '')
  if (!normalized) return '暂无确定性建议'
  return RECOMMENDED_ACTION_LABELS[normalized] || normalized
}

function countryComparisonRows(countries) {
  const allRows = Array.isArray(countries && countries.all) ? countries.all : []
  const messageRows = Array.isArray(countries && countries.withMessages) ? countries.withMessages : []
  const byCountry = new Map()
  for (const row of allRows) {
    byCountry.set(row.country, {
      country: row.country,
      allConversations: row.conversations,
      allBuyers: row.buyers,
      messageConversations: 0,
      messageBuyers: 0,
    })
  }
  for (const row of messageRows) {
    const target = byCountry.get(row.country) || {
      country: row.country,
      allConversations: 0,
      allBuyers: 0,
      messageConversations: 0,
      messageBuyers: 0,
    }
    target.messageConversations = row.conversations
    target.messageBuyers = row.buyers
    byCountry.set(row.country, target)
  }
  return [...byCountry.values()]
}

function highestPrioritySummary(buyers) {
  const levels = [
    { value: 'high', label: '高' },
    { value: 'medium', label: '中' },
    { value: 'low', label: '低' },
  ]
  for (const level of levels) {
    const count = buyers.filter((row) => row.priority === level.value).length
    if (count) return { label: '当前清单最高优先级', value: `${level.label}（${count} 条）` }
  }
  return { label: '当前清单最高优先级', value: '暂无' }
}

function highIntentSummary(buyers) {
  const count = buyers.filter((row) => row.intent === 'high').length
  return { label: '当前清单高意向会话', value: `${count} 条` }
}

function metricValue(reportData, key) {
  const metric = reportData.metrics.find((item) => item.ref === `fact.totals.${key}`)
  return metric ? metric.value : 0
}

function renderReportSummary(reportData) {
  const priority = highestPrioritySummary(reportData.buyers)
  const highIntent = highIntentSummary(reportData.buyers)
  const accountScope = reportData.scope.accountCount
    ? `${reportData.scope.label}（${reportData.scope.accountCount} 个账号）`
    : reportData.scope.label
  const coverage = reportData.coverage.partial ? '部分覆盖' : '完整覆盖'
  const conversations = metricValue(reportData, 'totalConversations')
  const messages = metricValue(reportData, 'totalMessages')
  return `<section><h2>报告摘要与数据口径</h2><div class="summary-grid">
<article class="summary-item"><span>覆盖状态</span><strong>${escapeHtml(coverage)}</strong><p>仅统计成功获取并进入当前报告的数据。</p></article>
<article class="summary-item"><span>账号范围</span><strong>${escapeHtml(accountScope)}</strong><p>账号数量按本次任务选择范围展示，不公开账号内部标识。</p></article>
<article class="summary-item"><span>会话与消息</span><strong>${escapeHtml(conversations)} 个会话 / ${escapeHtml(messages)} 条消息</strong><p>会话按对话记录统计，不等同于独立询盘或独立买家；消息按已获取记录统计。</p></article>
<article class="summary-item"><span>${escapeHtml(priority.label)}</span><strong>${escapeHtml(priority.value)}</strong><p>数量仅基于当前展示清单；线索按会话信号规则生成，不等同于成交概率或独立买家数。</p></article>
<article class="summary-item"><span>${escapeHtml(highIntent.label)}</span><strong>${escapeHtml(highIntent.value)}</strong><p>意向依据来自买家消息信号并按会话判断，不等同于平台客户等级或独立买家数。</p></article>
</div></section>`
}

function factLabelMap(reportData) {
  return new Map(reportData.aiContract.fact_refs.map((item) => [item.ref, item.display]))
}

function renderAiSections(reportData, insights, aiEnhancement = null) {
  if (!insights.length) {
    const unavailable = aiEnhancement && aiEnhancement.status === 'unavailable'
    const message = unavailable
      ? '本次 AI 洞察未能稳定应用，报告仍完整展示确定性数据。'
      : '本次未提供 AI 洞察，报告仅展示确定性数据。'
    return `<section><h2>AI 分析</h2><p class="empty">${message}</p></section>`
  }
  const labels = factLabelMap(reportData)
  const evidence = new Map(reportData.evidence.map((item) => [item.ref, item]))
  const subjects = new Map(reportData.aiContract.subject_refs.map((item) => [item.ref, item.label]))
  const slotLabels = {
    executive_narrative: '总体判断',
    customer_insights: '客户意向解释',
    market_product_analysis: '产品与市场洞察',
    root_cause_hypotheses: '待验证根因',
    risks_limitations: '风险与局限',
    recommendations: '运营建议',
  }
  return Object.keys(SLOT_RULES).map((slot) => {
    const items = insights.filter((item) => item.slot === slot)
    if (!items.length) return ''
    return `<section><h2>${escapeHtml(slotLabels[slot])}</h2><div class="insight-grid">${items.map((item) => {
      const refs = item.factRefs.map((ref) => labels.get(ref) || ref)
      const evidenceItems = item.evidenceRefs.map((ref) => evidence.get(ref)).filter(Boolean)
      const subjectLabel = item.subjectRef ? subjects.get(item.subjectRef) : ''
      return `<article class="insight"><div class="tags"><span>${escapeHtml(item.kind)}</span><span>可信度 ${escapeHtml(item.confidence)}</span></div>${subjectLabel ? `<p class="subject"><strong>分析对象：</strong>${escapeHtml(subjectLabel)}</p>` : ''}<h3>${escapeHtml(item.title)}</h3><p class="narrative">${escapeHtml(item.text)}</p>${refs.length ? `<p class="refs">数据依据：${refs.map(escapeHtml).join(' · ')}</p>` : ''}${evidenceItems.map(renderAiEvidence).join('')}${item.validationPlan ? `<p class="validation-plan"><strong>验证方式：</strong>${escapeHtml(item.validationPlan)}</p>` : ''}</article>`
    }).join('')}</div></section>`
  }).join('')
}

function renderHtml(reportData, insights, aiEnhancement = null) {
  const partial = reportData.coverage.partial
  const evidenceByRef = new Map(reportData.evidence.map((item) => [item.ref, item]))
  const aiNotice = aiEnhancement && ['partial', 'unavailable'].includes(aiEnhancement.status)
    ? `<div class="banner"><strong>AI 增强提示：</strong>${aiEnhancement.status === 'partial' ? '部分洞察已应用，无效或缺失项已省略；确定性数据不受影响。' : 'AI 文本未能稳定应用；本报告仍可正常展示确定性数据。'}</div>`
    : ''
  return `<!doctype html>
<!-- ${RENDERER_MARKER} -->
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>询盘分析报告</title>
<style>
:root{color-scheme:light;--ink:#172033;--muted:#64748b;--line:#dbe3ef;--card:#fff;--bg:#f4f7fb;--brand:#3346d3;--warn:#9a5b00}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif}.page{max-width:1120px;margin:auto;padding:36px 24px 64px}header{background:linear-gradient(135deg,#172554,#3346d3);color:#fff;border-radius:18px;padding:30px}header h1{margin:0 0 8px;font-size:28px}header p{margin:3px 0;opacity:.88}.banner{margin:18px 0;padding:12px 16px;border-radius:10px;background:#fff4dc;color:var(--warn);border:1px solid #f4cf82}.metrics,.insight-grid,.summary-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px}.metric,.insight,.summary-item,section{background:var(--card);border:1px solid var(--line);border-radius:14px}.metric,.summary-item{padding:18px}.metric strong{display:block;font-size:27px;color:var(--brand)}.summary-item strong{display:block;margin-top:5px;font-size:18px;color:var(--brand);overflow-wrap:anywhere}.summary-item p,.section-note{margin:8px 0 0;color:var(--muted)}section{margin-top:18px;padding:22px}h2{font-size:19px;margin:0 0 14px}h3{font-size:16px;margin:8px 0}.table-wrap{overflow:auto;margin-top:12px}table{width:100%;border-collapse:collapse}table.follow-up-table{min-width:1480px}table.unread-table{min-width:720px}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap;vertical-align:top}th{color:var(--muted);font-weight:600;background:#f8fafc}.cell-wrap{white-space:normal;min-width:180px;max-width:360px;overflow-wrap:anywhere}.insight{padding:17px}.tags span{display:inline-block;margin-right:6px;padding:2px 8px;border-radius:999px;background:#eef2ff;color:#3730a3;font-size:12px}.narrative{white-space:pre-wrap}.refs,.validation-plan,.empty{color:var(--muted)}blockquote{margin:12px 0;padding:8px 12px;border-left:3px solid #a5b4fc;background:#f8fafc;color:#475569}footer{margin-top:22px;color:var(--muted);text-align:center}@media(max-width:640px){.page{padding:18px 12px 40px}header,section{padding:18px}.summary-grid{grid-template-columns:1fr}}
</style>
</head>
<body><main class="page">
<header><h1>询盘分析报告</h1><p>分析范围：${escapeHtml(reportData.scope.label)}${reportData.scope.accountCount ? `（${escapeHtml(reportData.scope.accountCount)} 个账号）` : ''}</p><p>分析周期：${escapeHtml(reportData.dateRange.startDate)} 至 ${escapeHtml(reportData.dateRange.endDate)}（${escapeHtml(reportData.dateRange.timezone)}）</p><p>数据与 AI 解读分层展示；精确数字均来自确定性统计。</p></header>
${partial ? `<div class="banner"><strong>覆盖提示：</strong>本报告只覆盖成功获取的数据。Ready 失败项 ${escapeHtml(reportData.coverage.sourceFailureCount)} 个，去重后覆盖说明 ${escapeHtml(reportData.coverage.warningCount)} 条。${reportData.coverage.warnings.map(escapeHtml).join('；')}${reportData.coverage.warningOmittedCount ? `；另有 ${escapeHtml(reportData.coverage.warningOmittedCount)} 条说明未展示` : ''}</div>` : ''}
${aiNotice}
${renderReportSummary(reportData)}
<section><h2>核心数据</h2><div class="metrics">${reportData.metrics.map((metric) => `<div class="metric"><span>${escapeHtml(metric.label)}</span><strong>${escapeHtml(metric.value)}</strong></div>`).join('')}</div></section>
${renderAiSections(reportData, insights, aiEnhancement)}
<section><h2>国家/地区分布</h2><p class="section-note">“纳入会话”包含当前范围内进入统计的全部会话；“有消息会话”仅统计分析周期内实际获取到消息的会话，两者均不等同于独立询盘数。</p>${renderTable([
    { key: 'country', label: '国家/地区' },
    { key: 'allConversations', label: '纳入会话' },
    { key: 'allBuyers', label: '纳入买家' },
    { key: 'messageConversations', label: '有消息会话' },
    { key: 'messageBuyers', label: '有消息买家' },
  ], countryComparisonRows(reportData.countries))}</section>
<section><h2>消息信号</h2>${renderTable([{ key: 'label', label: '信号' }, { key: 'conversations', label: '会话数' }, { key: 'percent', label: '占有消息会话比例', render: (row) => `${row.percent}%` }], reportData.messageSignals)}</section>
<section><h2>显式产品卡片信号</h2><p class="section-note">这里只统计消息中可确定关联到产品卡片的信号，不等同于独立产品询盘数。</p>${renderTable([{ key: 'productName', label: '产品', wrap: true }, { key: 'conversationMentions', label: '涉及会话' }, { key: 'buyerMessageMentions', label: '买家提及' }, { key: 'uniqueBuyers', label: '买家数' }, { key: 'countries', label: '国家/地区', wrap: true, render: (row) => row.countries.join('、') || '暂无' }], reportData.products)}</section>
<section><h2>重点买家跟进清单</h2><p class="section-note">每行是按一个会话生成的线索；同一买家可能出现多行。评分、优先级和建议由已获取会话信号确定性生成，不等同于成交概率。</p>${renderTable([
    { key: 'contactName', label: '买家', wrap: true },
    { key: 'country', label: '国家/地区' },
    { key: 'contactLevel', label: '联系人等级', render: (row) => displayOrFallback(row.contactLevel, '未知') },
    { key: 'priority', label: '优先级', render: (row) => localizedLevel(row.priority) },
    { key: 'intent', label: '买家意向', render: (row) => localizedLevel(row.intent) },
    { key: 'priorityScore', label: '规则优先级分' },
    { key: 'merchantUnreadMessages', label: '会话快照商家未读' },
    { key: 'signals', label: '信号', wrap: true, render: (row) => row.signals.join('、') || '暂无' },
    { key: 'products', label: '关联产品', wrap: true, render: (row) => row.products.join('、') || '暂无关联产品' },
    { key: 'evidenceRef', label: '买家原话（含时间）', wrap: true, render: (row) => renderBuyerEvidence(row, evidenceByRef) },
    { key: 'recommendedAction', label: '建议跟进', wrap: true, render: (row) => renderRecommendedAction(row.recommendedAction) },
  ], reportData.buyers, { className: 'follow-up-table' })}</section>
<section><h2>未读待处理队列</h2><p class="section-note"><strong>口径说明：</strong>这里展示数据拉取时会话快照中的商家当前/累计未读数，用于识别待处理积压；不等于本分析周期新增未读，也不代表买家采购意向。</p>${renderTable([
    { key: 'contactName', label: '联系人', wrap: true },
    { key: 'country', label: '国家/地区' },
    { key: 'contactLevel', label: '联系人等级', render: (row) => displayOrFallback(row.contactLevel, '未知') },
    { key: 'merchantUnreadMessages', label: '快照未读数' },
  ], reportData.unreadContacts, { className: 'unread-table' })}</section>
<footer>固定模板生成 · AI 内容仅位于明确标记的分析区块</footer>
</main></body></html>
`
}

function validateRenderedHtml(html) {
  const source = typeof html === 'string' ? html : ''
  const unresolvedPlaceholders = []
  const placeholderPatterns = [
    /\{\s*\}/g,
    /\{\{[^{}\n]+\}\}/g,
    /\$\{[^{}\n]+\}/g,
    /__PLACEHOLDER_[A-Z0-9_]*__/g,
    /\[\[[A-Z][A-Z0-9_]*\]\]/g,
  ]
  for (const pattern of placeholderPatterns) {
    for (const match of source.matchAll(pattern)) unresolvedPlaceholders.push(match[0])
  }
  const externalResources = []
  const resourcePatterns = [
    /<(?:script|link|img|iframe|source|video|audio|object|embed|form|base)\b[^>]*(?:src|href|action|data)\s*=\s*["']([^"']+)["']/gi,
    /url\(\s*["']?([^)'"\s]+)["']?\s*\)/gi,
  ]
  for (const pattern of resourcePatterns) {
    for (const match of source.matchAll(pattern)) externalResources.push(match[1])
  }
  const rendererMarkerValid = source.includes(`<!-- ${RENDERER_MARKER} -->`)
  const cspValid = /<meta\s+http-equiv="Content-Security-Policy"\s+content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">/i.test(source)
  const noScripts = !/<script\b|<[^>]+\b(?:src|href)\s*=\s*["']\s*javascript:|<[^>]+\son[a-z]+\s*=/i.test(source)
  const noExternalUrls = !/https?:\/\/|file:\/\/|(?:^|[\s"'])\/\//i.test(source)
  const safeToPresent = Boolean(
    source
    && rendererMarkerValid
    && cspValid
    && noScripts
    && noExternalUrls
    && unresolvedPlaceholders.length === 0
    && externalResources.length === 0
  )
  return {
    safeToPresent,
    rendererMarkerValid,
    cspValid,
    noScripts,
    unresolvedPlaceholders: [...new Set(unresolvedPlaceholders)],
    externalResources: [...new Set(externalResources)],
  }
}

function atomicWrite(filePath, bytes) {
  const tempPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`)
  fs.writeFileSync(tempPath, bytes, { flag: 'wx', mode: 0o600 })
  fs.renameSync(tempPath, filePath)
}

function assertNoProtectedData(content, sensitiveValues, label) {
  for (const value of sensitiveValues) {
    if (value.length >= 4 && content.includes(value)) throw new Error(`${label} leaked protected source data`)
  }
  if (/sha256:[a-f0-9]{64}|\b\d{13,20}\b|file:\/\/\/|\/(?:Users|private|var|tmp|home|workspace|opt)\/|\bready\//i.test(content)) {
    throw new Error(`${label} contains a protected token, identifier, or internal path`)
  }
}

function makeFileDescriptor(filePath, bytes) {
  return {
    path: path.resolve(filePath),
    sha256: sha256(bytes),
    bytes: bytes.length,
  }
}

function readBoundFile(descriptor, label, expectedPath = '') {
  requireObject(descriptor, label)
  const filePath = typeof descriptor.path === 'string' ? descriptor.path : ''
  if (!filePath || !path.isAbsolute(filePath)) throw new Error(`${label}.path must be absolute`)
  if (expectedPath && path.resolve(filePath) !== path.resolve(expectedPath)) {
    throw new Error(`${label}.path does not match the canonical bundle path`)
  }
  if (!Number.isSafeInteger(descriptor.bytes) || descriptor.bytes <= 0) {
    throw new Error(`${label}.bytes must be a positive safe integer`)
  }
  if (typeof descriptor.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(descriptor.sha256)) {
    throw new Error(`${label}.sha256 must be a lowercase SHA-256 digest`)
  }
  const stat = fs.lstatSync(filePath)
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`${label}.path must be a non-symlink regular file`)
  if (stat.size !== descriptor.bytes) throw new Error(`${label} byte size mismatch`)
  const bytes = fs.readFileSync(filePath)
  if (bytes.length !== descriptor.bytes) throw new Error(`${label} byte size changed while reading`)
  if (sha256(bytes) !== descriptor.sha256) throw new Error(`${label} SHA-256 mismatch`)
  return bytes
}

function parseJsonBytes(bytes, label) {
  try {
    return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error.message}`)
  }
}

function requireExactBytes(actual, expected, label) {
  if (!actual.equals(expected)) throw new Error(`${label} does not match the canonical renderer output`)
}

function requireSameJson(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${label} does not match the reconstructed value`)
}

function verifyReportBundle({ receipt, runDir }) {
  requireObject(receipt, 'receipt')
  if (!path.isAbsolute(runDir)) throw new Error('runDir must be absolute')
  const canonicalRunDir = path.resolve(runDir)
  if (receipt.schemaVersion !== RECEIPT_SCHEMA) throw new Error('receipt schemaVersion mismatch')
  if (receipt.profile !== PROFILE || receipt.deliveryMode !== DELIVERY_MODE) throw new Error('receipt profile or deliveryMode mismatch')
  const runId = requireString(receipt.runId, 'receipt.runId', { max: 128 })
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(runId)) throw new Error('receipt runId is invalid')
  if (path.basename(canonicalRunDir) !== runId) throw new Error('runDir basename does not match receipt runId')
  const createdAt = requireString(receipt.createdAt, 'receipt.createdAt', { max: 40 })
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(createdAt) || new Date(createdAt).toISOString() !== createdAt) {
    throw new Error('receipt createdAt must be a canonical ISO UTC timestamp')
  }
  requireObject(receipt.inputs, 'receipt.inputs')
  const reportDataPath = path.join(canonicalRunDir, 'report_data.json')
  const insightPlanPath = path.join(canonicalRunDir, 'insight_plan.json')
  const canonicalAiProsePath = path.join(canonicalRunDir, 'ai_prose.json')
  const canonicalAiPath = path.join(canonicalRunDir, 'ai_insights.json')
  const htmlPath = path.join(canonicalRunDir, 'report.html')
  const factsBytes = readBoundFile(receipt.inputs.facts, 'receipt.inputs.facts')
  const facts = parseJsonBytes(factsBytes, 'bound facts')
  const sensitiveValues = collectSensitiveValues(facts)
  const rebuiltReportData = buildReportData(facts, { runId, createdAt })
  const expectedReportDataBytes = canonicalJsonBytes(rebuiltReportData)
  const actualReportDataBytes = readBoundFile(
    receipt.inputs.reportData,
    'receipt.inputs.reportData',
    reportDataPath,
  )
  requireExactBytes(actualReportDataBytes, expectedReportDataBytes, 'report_data.json')

  const rebuiltInsightPlan = buildInsightPlan(rebuiltReportData)
  const expectedInsightPlanBytes = canonicalJsonBytes(rebuiltInsightPlan)
  const actualInsightPlanBytes = readBoundFile(
    receipt.inputs.insightPlan,
    'receipt.inputs.insightPlan',
    insightPlanPath,
  )
  requireExactBytes(actualInsightPlanBytes, expectedInsightPlanBytes, 'insight_plan.json')

  const aiRequested = receipt.inputs.aiInsights !== null
  let insights = []
  let rejectedCount = 0
  let expectedCount = 0
  if (!aiRequested) {
    if (fs.existsSync(canonicalAiPath)) throw new Error('ai_insights.json exists but receipt.inputs.aiInsights is null')
  } else {
    const aiBytes = readBoundFile(
      receipt.inputs.aiInsights,
      'receipt.inputs.aiInsights',
      canonicalAiPath,
    )
    const ai = parseJsonBytes(aiBytes, 'bound ai_insights.json')
    insights = validateAiInsights(ai, rebuiltReportData, sensitiveValues)
    requireExactBytes(aiBytes, canonicalJsonBytes(canonicalAiDocument(insights)), 'ai_insights.json')
  }
  if (receipt.inputs.aiProse === null) {
    if (fs.existsSync(canonicalAiProsePath)) throw new Error('ai_prose.json exists but receipt.inputs.aiProse is null')
    if (aiRequested) {
      requireObject(receipt.aiEnhancement, 'receipt.aiEnhancement')
      rejectedCount = requireNonNegativeInteger(receipt.aiEnhancement.rejectedCount, 'receipt.aiEnhancement.rejectedCount')
      expectedCount = insights.length + rejectedCount
    }
  } else {
    if (!aiRequested) throw new Error('bound aiProse requires bound canonical aiInsights')
    const proseBytes = readBoundFile(
      receipt.inputs.aiProse,
      'receipt.inputs.aiProse',
      canonicalAiProsePath,
    )
    const canonicalProse = parseJsonBytes(proseBytes, 'bound ai_prose.json')
    const verifiedProse = validateCanonicalAiProse(canonicalProse, rebuiltInsightPlan, sensitiveValues)
    requireExactBytes(proseBytes, canonicalJsonBytes(canonicalProse), 'ai_prose.json')
    requireSameJson(canonicalAiDocument(verifiedProse.insights), canonicalAiDocument(insights), 'compiled ai_insights.json')
    rejectedCount = verifiedProse.rejected.length
    expectedCount = rebuiltInsightPlan.items.length
  }
  const state = deriveDeliveryState(rebuiltReportData, {
    aiRequested,
    acceptedCount: insights.length,
    rejectedCount,
    expectedCount,
  })
  if (receipt.aiInsightsApplied !== state.aiInsightsApplied) throw new Error('receipt aiInsightsApplied mismatch')
  if (receipt.aiInsightsApplied && receipt.inputs.aiInsights === null) throw new Error('applied AI requires a bound aiInsights input')
  requireSameJson(receipt.aiEnhancement, state.aiEnhancement, 'receipt aiEnhancement')
  if (receipt.status !== state.status) throw new Error('receipt status mismatch')
  requireSameJson(receipt.coverage, rebuiltReportData.coverage, 'receipt coverage')
  requireSameJson(receipt.warnings, state.warnings, 'receipt warnings')
  if (receipt.factsSha256 !== receipt.inputs.facts.sha256) throw new Error('receipt factsSha256 mismatch')
  requireSameJson(receipt.renderer, {
    id: RENDERER_ID,
    version: RENDERER_VERSION,
    templateHash: TEMPLATE_HASH,
  }, 'receipt renderer')

  const artifacts = Array.isArray(receipt.artifacts) ? receipt.artifacts : []
  const htmlArtifacts = artifacts.filter((item) => isObject(item) && item.kind === 'html')
  if (artifacts.length !== 1 || htmlArtifacts.length !== 1) throw new Error('receipt must bind exactly one HTML artifact')
  const htmlDescriptor = htmlArtifacts[0]
  const actualHtmlBytes = readBoundFile(htmlDescriptor, 'receipt.artifacts[0]', htmlPath)
  const expectedHtmlBytes = Buffer.from(renderHtml(rebuiltReportData, insights, state.aiEnhancement), 'utf8')
  requireExactBytes(actualHtmlBytes, expectedHtmlBytes, 'report.html')
  const htmlValidation = validateRenderedHtml(actualHtmlBytes.toString('utf8'))
  if (!htmlValidation.safeToPresent) throw new Error('report.html failed renderer safety validation')
  requireObject(receipt.validation, 'receipt.validation')
  const expectedValidationFlags = {
    factsValid: true,
    aiProvided: aiRequested,
    aiValid: rejectedCount === 0,
    safeToPresent: true,
    rendererMarkerValid: htmlValidation.rendererMarkerValid,
    cspValid: htmlValidation.cspValid,
    noScripts: htmlValidation.noScripts,
  }
  for (const [key, expected] of Object.entries(expectedValidationFlags)) {
    if (receipt.validation[key] !== expected) throw new Error(`receipt validation.${key} mismatch`)
  }
  requireSameJson(receipt.validation.unresolvedPlaceholders, htmlValidation.unresolvedPlaceholders, 'receipt unresolvedPlaceholders')
  requireSameJson(receipt.validation.externalResources, htmlValidation.externalResources, 'receipt externalResources')
  if (receipt.validation.factRefCount !== rebuiltReportData.aiContract.fact_refs.length) throw new Error('receipt factRefCount mismatch')
  if (receipt.validation.evidenceRefCount !== rebuiltReportData.aiContract.evidence_refs.length) throw new Error('receipt evidenceRefCount mismatch')
  if (receipt.validation.planItemCount !== rebuiltInsightPlan.items.length) throw new Error('receipt planItemCount mismatch')
  if (receipt.validation.insightCount !== insights.length) throw new Error('receipt insightCount mismatch')
  return {
    valid: true,
    safeToPresent: true,
    runId,
    htmlPath,
    sha256: sha256(actualHtmlBytes),
    bytes: actualHtmlBytes.length,
    status: state.status,
  }
}

function writeReport({ factsFile, aiFile = '', aiProseFile = '', outputDir, runId }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(String(runId || ''))) {
    throw new Error('runId must be a safe 1..128 character identifier')
  }
  if (aiFile && aiProseFile) throw new Error('--ai and --ai-prose are mutually exclusive')
  if (!path.isAbsolute(outputDir)) throw new Error('outputDir must be an absolute path')
  const targetDir = path.resolve(outputDir)
  if (path.basename(targetDir) !== runId) throw new Error('outputDir basename must exactly match runId')
  if (fs.existsSync(targetDir) && fs.lstatSync(targetDir).isSymbolicLink()) throw new Error('outputDir must not be a symbolic link')
  const factsInput = readJsonFile(factsFile, 'factsFile')
  const createdAt = new Date().toISOString()
  const reportData = buildReportData(factsInput.value, { runId, createdAt })
  const insightPlan = buildInsightPlan(reportData)
  const sensitiveValues = collectSensitiveValues(factsInput.value)
  const aiRequested = Boolean(aiFile || aiProseFile)
  let insights = []
  let rejected = []
  let canonicalAiProse = null
  let expectedCount = 0
  if (aiProseFile) {
    expectedCount = insightPlan.items.length
    try {
      const aiProseInput = readJsonFile(aiProseFile, 'aiProseFile')
      const compiled = compileAiProse(aiProseInput.value, insightPlan, sensitiveValues)
      insights = compiled.insights
      canonicalAiProse = compiled.document
      rejected = compiled.document.rejected
    } catch (_error) {
      rejected = [{ id: '$document', code: 'invalid_document' }]
      canonicalAiProse = { schemaVersion: AI_PROSE_SCHEMA, items: {}, rejected }
    }
  } else if (aiFile) {
    try {
      const aiInput = readJsonFile(aiFile, 'aiFile')
      const salvaged = salvageLegacyAiInsights(aiInput.value, reportData, sensitiveValues)
      insights = salvaged.insights
      rejected = salvaged.rejected
    } catch (_error) {
      rejected = [{ id: '$document', code: 'invalid_document' }]
    }
    expectedCount = insights.length + rejected.length
  }
  const state = deriveDeliveryState(reportData, {
    aiRequested,
    acceptedCount: insights.length,
    rejectedCount: rejected.length,
    expectedCount,
  })
  fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 })
  const reportDataPath = path.join(targetDir, 'report_data.json')
  const insightPlanPath = path.join(targetDir, 'insight_plan.json')
  const aiProsePath = path.join(targetDir, 'ai_prose.json')
  const aiInsightsPath = path.join(targetDir, 'ai_insights.json')
  const htmlPath = path.join(targetDir, 'report.html')
  const receiptPath = path.join(targetDir, 'delivery_receipt.json')
  const reportDataBytes = canonicalJsonBytes(reportData)
  const insightPlanBytes = canonicalJsonBytes(insightPlan)
  const reportDataText = reportDataBytes.toString('utf8')
  const aiProseBytes = canonicalAiProse ? canonicalJsonBytes(canonicalAiProse) : null
  const aiInsightsBytes = aiRequested ? canonicalJsonBytes(canonicalAiDocument(insights)) : null
  const htmlText = renderHtml(reportData, insights, state.aiEnhancement)
  assertNoProtectedData(reportDataText, sensitiveValues, 'report_data.json')
  assertNoProtectedData(insightPlanBytes.toString('utf8'), sensitiveValues, 'insight_plan.json')
  if (aiProseBytes) assertNoProtectedData(aiProseBytes.toString('utf8'), sensitiveValues, 'ai_prose.json')
  if (aiInsightsBytes) assertNoProtectedData(aiInsightsBytes.toString('utf8'), sensitiveValues, 'ai_insights.json')
  assertNoProtectedData(htmlText, sensitiveValues, 'report.html')
  const renderedValidation = validateRenderedHtml(htmlText)
  if (!renderedValidation.safeToPresent) {
    throw new Error(`Rendered HTML did not pass safety validation: ${JSON.stringify(renderedValidation)}`)
  }
  const htmlBytes = Buffer.from(htmlText, 'utf8')
  atomicWrite(reportDataPath, reportDataBytes)
  atomicWrite(insightPlanPath, insightPlanBytes)
  if (aiProseBytes) atomicWrite(aiProsePath, aiProseBytes)
  if (aiInsightsBytes) atomicWrite(aiInsightsPath, aiInsightsBytes)
  atomicWrite(htmlPath, htmlBytes)
  const receipt = {
    schemaVersion: RECEIPT_SCHEMA,
    status: state.status,
    profile: PROFILE,
    deliveryMode: DELIVERY_MODE,
    runId,
    createdAt,
    inputs: {
      facts: makeFileDescriptor(factsInput.path, factsInput.bytes),
      reportData: makeFileDescriptor(reportDataPath, reportDataBytes),
      insightPlan: makeFileDescriptor(insightPlanPath, insightPlanBytes),
      aiProse: aiProseBytes ? makeFileDescriptor(aiProsePath, aiProseBytes) : null,
      aiInsights: aiInsightsBytes ? makeFileDescriptor(aiInsightsPath, aiInsightsBytes) : null,
    },
    artifacts: [{
      kind: 'html',
      path: htmlPath,
      sha256: sha256(htmlBytes),
      bytes: htmlBytes.length,
      label: '询盘分析报告',
    }],
    factsSha256: sha256(factsInput.bytes),
    aiInsightsApplied: state.aiInsightsApplied,
    aiEnhancement: state.aiEnhancement,
    renderer: {
      id: RENDERER_ID,
      version: RENDERER_VERSION,
      templateHash: TEMPLATE_HASH,
    },
    coverage: reportData.coverage,
    validation: {
      factsValid: true,
      aiProvided: aiRequested,
      aiValid: rejected.length === 0,
      safeToPresent: renderedValidation.safeToPresent,
      rendererMarkerValid: renderedValidation.rendererMarkerValid,
      cspValid: renderedValidation.cspValid,
      noScripts: renderedValidation.noScripts,
      unresolvedPlaceholders: renderedValidation.unresolvedPlaceholders,
      externalResources: renderedValidation.externalResources,
      factRefCount: reportData.aiContract.fact_refs.length,
      evidenceRefCount: reportData.aiContract.evidence_refs.length,
      planItemCount: insightPlan.items.length,
      insightCount: insights.length,
    },
    warnings: state.warnings,
  }
  atomicWrite(receiptPath, Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`, 'utf8'))
  return {
    receipt,
    receiptPath,
    htmlPath,
    reportDataPath,
    insightPlanPath,
    aiProsePath: aiProseBytes ? aiProsePath : '',
    aiInsightsPath: aiInsightsBytes ? aiInsightsPath : '',
  }
}

const CLI_ARGS = new Map([
  ['--facts', 'factsFile'],
  ['--ai', 'aiFile'],
  ['--ai-prose', 'aiProseFile'],
  ['--output-dir', 'outputDir'],
  ['--run-id', 'runId'],
])
const CLI_USAGE = [
  'Usage: store-analysis-report.js --facts <analysis_facts.json> [--ai-prose <ai_prose.json> | --ai <legacy_ai_insights.json>] --output-dir <absolute_run_dir> --run-id <run_id>',
  '',
  'Use --ai-prose with ids from insight_plan.json. --ai remains available for legacy callers.',
].join('\n')

function parseArgs(argv) {
  if (argv.length === 1 && argv[0] === '--help') return { help: true }
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    const key = CLI_ARGS.get(flag)
    if (!key) throw new Error(`Unsupported argument: ${flag}`)
    if (Object.hasOwn(args, key)) throw new Error(`Duplicate argument: ${flag}`)
    const value = argv[index + 1]
    if (typeof value !== 'string' || !value.trim() || value.startsWith('--')) throw new Error(`${flag} requires a value`)
    args[key] = value
    index += 1
  }
  for (const key of ['factsFile', 'outputDir', 'runId']) {
    if (!args[key]) throw new Error(`Missing required argument: ${key}`)
  }
  if (args.aiFile && args.aiProseFile) throw new Error('--ai and --ai-prose are mutually exclusive')
  return args
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    process.stdout.write(`${CLI_USAGE}\n`)
    return
  }
  const result = writeReport(args)
  process.stdout.write(`${JSON.stringify({
    status: result.receipt.status,
    ai_enhancement: result.receipt.aiEnhancement.status,
    accepted: result.receipt.aiEnhancement.acceptedCount,
    rejected: result.receipt.aiEnhancement.rejectedCount,
    receipt_file: result.receiptPath,
    html_file: result.htmlPath,
  })}\n`)
}

if (require.main === module) {
  try {
    main()
  } catch (error) {
    process.stderr.write(`${error && error.stack ? error.stack : String(error)}\n`)
    process.exitCode = 1
  }
}

module.exports = {
  AI_PROSE_SCHEMA,
  AI_SCHEMA,
  INSIGHT_PLAN_SCHEMA,
  RENDERER_ID,
  RENDERER_VERSION,
  RECEIPT_SCHEMA,
  REPORT_DATA_SCHEMA,
  TEMPLATE_HASH,
  buildInsightPlan,
  buildReportData,
  compileAiProse,
  escapeHtml,
  parseArgs,
  renderHtml,
  validateAiInsights,
  validateRenderedHtml,
  verifyReportBundle,
  writeReport,
}
