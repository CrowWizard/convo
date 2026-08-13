'use strict'

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const PHOTO_VIDEO_RE = /\b(photo|photos|picture|pictures|pic|pics|video|videos|real[-\s]?time|in[-\s]?hand)\b|实拍|图片|照片|视频/i
const MANAGER_RE = /\bmanager\b|经理/i
const PLATFORM_CARD_RE = /^\s*\[\s*card\s*\]/i
const PRODUCT_CARD_PREFIX_RE = /^\s*(?:this\s+is\s+(?:an?\s+)?)?(?:single[\s_-]*)?product[\s_-]*card\b/i
const PRODUCT_CARD_HINT_RE = /\b(?:single[\s_-]*)?product[\s_-]*card\b/i
const INQUIRY_CARD_PREFIX_RE = /^\s*(?:this\s+is\s+(?:an?\s+)?)?inquir(?:y|ies)[\s_-]*card\b/i
const INQUIRY_CARD_HINT_RE = /\binquir(?:y|ies)[\s_-]*card\b/i
const PRODUCT_METADATA_RE = /\bproduct[\s_-]*(?:id|name)\s*(?:(?:is)\b|[:=])/i
const INQUIRY_NOTE_METADATA_RE = /(?:buyer(?:'s|’s)?[\s_-]*)?inquir(?:y|ies)[\s_-]*note\s*(?:(?:is)\b|[:=])|(?:the\s+)?note\s+of\s+(?:the\s+)?buyer(?:'s|’s)?\s+inquir(?:y|ies)\s*(?:(?:is)\b|[:=])/i
const PRICE_RE = /\b(price|pricing|quote|quotation|cost|how much|lowest price|better price|shipping price)\b|报价|价格|总价/i
const SAMPLE_RE = /\b(sample|samples)\b|样品/i
const QUANTITY_RE = /\b(\d+(?:\.\d+)?\s*(pcs?|pieces?|units?|shirts?|tees?|hoodies?|sets?|bags?|items?|pairs?|boxes?|cartons?)|moq|minimum order|quantity|place an order|place order|ready to order|proceed with (?:the )?order)\b|(?:买|要|需要|订购|订)\s*\d+(?:\.\d+)?\s*(?:个|件|套|箱|袋|双|台|支|片|米|公斤|千克)|下单|起订|数量/i
const PAYMENT_RE = /\b(paypal|payment|pay|bank transfer|credit card|trade assurance)\b|付款|支付/i
const SHIPPING_RE = /\b(shipping|ship|delivery|freight|address|send to|logistics)\b|物流|运费|发货|地址/i
const CATALOG_RE = /\b(catalog|catalogue|product\s+list|price\s+list|what else do you have)\b|目录|产品列表|价目表/i
const INTEREST_RE = /\b(interested|business|cooperation|partnership|work together|buying|want to buy)\b|感兴趣|合作/i
const NEGATIVE_RE = /\b(ignored|ignore|waiting|when will you|get the photos|disappointed|unhappy|angry)\b|被忽视|忽略|失望/i
const READY_PROVENANCE_FILE = 'provenance_ready.json'
const READY_PROVENANCE_SCHEMA = 'chat_analysis_provenance_ready_v1'
const MAX_READY_ACCOUNT_IDS = 200
function parseJsonContent(content, filePath) {
  try {
    return JSON.parse(content.replace(/^\uFEFF/, ''))
  } catch (error) {
    const message = error && error.message ? error.message : String(error)
    throw new Error(`Failed to parse JSON file ${path.resolve(filePath)}: ${message}`)
  }
}

function readJson(filePath) {
  return parseJsonContent(fs.readFileSync(filePath, 'utf8'), filePath)
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex')
}

function sha256Bytes(bytes) {
  const hash = crypto.createHash('sha256')
  hash.update(bytes)
  return `sha256:${hash.digest('hex')}`
}

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function normalizePayload(payload, key) {
  if (Array.isArray(payload)) return payload
  if (payload && Array.isArray(payload[key])) return payload[key]
  return []
}

function requireReadyConversationIds(conversations, label) {
  const idCounts = new Map()
  for (let index = 0; index < conversations.length; index += 1) {
    const item = conversations[index]
    const conversationId = item && typeof item === 'object' && !Array.isArray(item)
      ? item.conversationId
      : null
    if (typeof conversationId !== 'string' || !conversationId.trim()) {
      throw new Error(`${label}[${index}].conversationId must be a non-empty string`)
    }
    // conversationId is only unique within one seller account. Multi-account
    // Ready data can legitimately contain the same ID more than once.
    idCounts.set(conversationId, (idCounts.get(conversationId) || 0) + 1)
  }
  return idCounts
}

function safeString(value) {
  return value == null ? '' : String(value)
}

function hasObjectKeys(value, requiredKeys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return requiredKeys.every((key) => Object.hasOwn(value, key))
}

function compactString(value) {
  return safeString(value).replace(/\s+/g, ' ').trim()
}

function summarizeReadyFailure(value, index) {
  if (typeof value === 'string') {
    return compactString(value).slice(0, 400) || `failed work item ${index + 1} has no reason`
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const details = ['reason', 'message', 'error', 'code', 'stage', 'status']
      .map((key) => compactString(value[key]))
      .filter(Boolean)
    if (details.length > 0) return [...new Set(details)].join(' / ').slice(0, 400)
  }
  return `failed work item ${index + 1} has no reason`
}

function validateRelativeReadyRef(value, analysisRequestId, basename) {
  const ref = safeString(value)
  const expected = `ready/${analysisRequestId}/${basename}`
  if (ref !== expected || ref.includes('\\') || path.posix.normalize(ref) !== ref) {
    throw new Error(`${basename} ref must be exactly ${expected}`)
  }
  return ref
}

function resolveVerifiedReadyFile(storeRoot, relativeRef, label) {
  const segments = relativeRef.split('/')
  const resolved = path.resolve(storeRoot, ...segments)
  if (!fs.statSync(resolved).isFile()) {
    throw new Error(`${label} must be a regular file`)
  }
  return resolved
}

function validateReadyAccountIDs(accountIds, label) {
  if (
    !Array.isArray(accountIds)
    || accountIds.length < 1
    || accountIds.length > MAX_READY_ACCOUNT_IDS
  ) {
    throw new Error(`${label} must contain 1..${MAX_READY_ACCOUNT_IDS} account IDs`)
  }
  const seen = new Set()
  for (let index = 0; index < accountIds.length; index += 1) {
    const accountId = accountIds[index]
    if (typeof accountId !== 'string' || !/^\d{1,20}$/.test(accountId)) {
      throw new Error(`${label}[${index}] must be a 1..20 digit JSON string`)
    }
    if (seen.has(accountId)) {
      throw new Error(`${label} must not contain duplicate account IDs`)
    }
    seen.add(accountId)
  }
}

function validateReadyRequest(request, analysisRequestId) {
  if (!hasObjectKeys(
    request,
    ['analysisRequestId', 'scope', 'timeRange', 'include', 'policyProfile'],
  )) {
    throw new Error('Ready provenance request has an unexpected shape')
  }
  if (
    request.analysisRequestId !== analysisRequestId
    || !hasObjectKeys(request.scope, ['domain', 'accountIds'])
    || request.scope.domain !== 'icbu'
  ) {
    throw new Error('Ready provenance request scope or identity is invalid')
  }
  validateReadyAccountIDs(request.scope.accountIds, 'Ready provenance request scope.accountIds')
  if (
    !hasObjectKeys(request.timeRange, ['startDate', 'endDate', 'timezone'])
    || !/^\d{4}-\d{2}-\d{2}$/.test(request.timeRange.startDate)
    || !/^\d{4}-\d{2}-\d{2}$/.test(request.timeRange.endDate)
    || request.timeRange.endDate < request.timeRange.startDate
    || request.timeRange.timezone !== 'Asia/Shanghai'
  ) {
    throw new Error('Ready provenance request timeRange is invalid')
  }
  if (
    !hasObjectKeys(request.include, ['conversations', 'messages'])
    || request.include.conversations !== true
    || request.include.messages !== true
    || request.policyProfile !== 'messageShardInteractive'
  ) {
    throw new Error('Ready provenance request must include conversations and messages')
  }
}

function requireReadyCount(meta, field, label) {
  const value = meta[field]
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label}.${field} must be a non-negative integer`)
  }
  return value
}

function validateReadyMeta(meta, request, label) {
  if (
    !meta
    || typeof meta !== 'object'
    || Array.isArray(meta)
    || !hasObjectKeys(meta.scope, ['domain', 'accountIds'])
    || meta.scope.domain !== request.scope.domain
    || !Array.isArray(meta.scope.accountIds)
    || JSON.stringify(meta.scope.accountIds) !== JSON.stringify(request.scope.accountIds)
    || !hasObjectKeys(meta.timeRange, ['startDate', 'endDate', 'timezone'])
    || meta.timeRange.startDate !== request.timeRange.startDate
    || meta.timeRange.endDate !== request.timeRange.endDate
    || meta.timeRange.timezone !== request.timeRange.timezone
  ) {
    throw new Error(`${label} meta scope/timeRange does not match the Ready provenance request`)
  }
}

function validateReadyDiagnostics(payload, label) {
  if (!Array.isArray(payload.failures)) {
    throw new Error(`${label} failures must be an array`)
  }
  if (!Array.isArray(payload.warnings)) {
    throw new Error(`${label} warnings must be an array`)
  }
  const declaredFailures = requireReadyCount(
    payload.meta,
    'totalFailedWorkItems',
    `${label} meta`,
  )
  if (declaredFailures !== payload.failures.length) {
    throw new Error(`${label} meta.totalFailedWorkItems does not match failures length`)
  }
}

function validateReadyConversations(conversations) {
  const optionalStringFields = [
    'contactAliId',
    'contactLevel',
    'contactName',
    'country',
  ]

  for (let index = 0; index < conversations.length; index += 1) {
    const conversation = conversations[index]
    for (const field of optionalStringFields) {
      if (Object.hasOwn(conversation, field) && typeof conversation[field] !== 'string') {
        throw new Error(
          `conversations_ready.json conversations[${index}].${field} must be a string when present`,
        )
      }
    }
    if (
      Object.hasOwn(conversation, 'unreadMessageCount')
      && (
        !Number.isSafeInteger(conversation.unreadMessageCount)
        || conversation.unreadMessageCount < 0
      )
    ) {
      throw new Error(
        `conversations_ready.json conversations[${index}].unreadMessageCount must be a non-negative integer when present`,
      )
    }
    if (
      Object.hasOwn(conversation, 'hasUnread')
      && (
        typeof conversation.hasUnread !== 'boolean'
        || conversation.hasUnread !== (conversation.unreadMessageCount > 0)
      )
    ) {
      throw new Error(
        `conversations_ready.json conversations[${index}].hasUnread must match unreadMessageCount`,
      )
    }
  }
}

function prepareReadyManifestDescriptor(readyManifestFile, readyToken) {
  if (!readyManifestFile || !path.isAbsolute(readyManifestFile)) {
    throw new Error('readyManifestFile must be an absolute path')
  }
  if (!/^sha256:[a-f0-9]{64}$/.test(safeString(readyToken))) {
    throw new Error('readyToken must be a canonical sha256 token')
  }
  const manifestPath = path.resolve(readyManifestFile)
  if (
    path.basename(manifestPath) !== 'dataset_manifest.json'
    || !fs.statSync(manifestPath).isFile()
  ) {
    throw new Error('readyManifestFile must point to dataset_manifest.json')
  }
  const readyDir = path.dirname(manifestPath)
  const analysisRequestId = path.basename(readyDir)
  const readyRoot = path.dirname(readyDir)
  if (
    path.basename(readyRoot) !== 'ready'
    || analysisRequestId.length > 128
    || analysisRequestId.includes('..')
    || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(analysisRequestId)
  ) {
    throw new Error('readyManifestFile must match ready/<analysisRequestId>/dataset_manifest.json')
  }
  const manifestBytes = fs.readFileSync(manifestPath)
  if (sha256Bytes(manifestBytes) !== readyToken) {
    throw new Error('readyToken does not match the exact DatasetManifest bytes')
  }
  const manifest = parseJsonContent(manifestBytes.toString('utf8'), manifestPath)
  if (
    manifest.schemaVersion !== 1
    || manifest.analysisRequestId !== analysisRequestId
    || !manifest.artifacts
    || typeof manifest.artifacts !== 'object'
    || Array.isArray(manifest.artifacts)
  ) {
    throw new Error('DatasetManifest identity or artifact contract is invalid')
  }

  const conversationPath = path.join(readyDir, 'conversations_ready.json')
  const conversationBytes = fs.readFileSync(conversationPath)
  if (sha256Bytes(conversationBytes) !== manifest.artifacts['conversations_ready.json']) {
    throw new Error('Ready artifact conversations_ready.json checksum mismatch')
  }
  const conversationPayload = parseJsonContent(
    conversationBytes.toString('utf8'),
    conversationPath,
  )
  const fallbackRequest = {
    analysisRequestId,
    scope: conversationPayload && conversationPayload.meta && conversationPayload.meta.scope,
    timeRange: conversationPayload && conversationPayload.meta && conversationPayload.meta.timeRange,
    include: { conversations: true, messages: true },
    policyProfile: 'messageShardInteractive',
  }
  let provenanceStatus = 'legacy_missing'
  let terminalStatus = 'unknown'
  let partial = null
  let warnings = []
  let failures = []
  let request = fallbackRequest
  if (Object.hasOwn(manifest.artifacts, READY_PROVENANCE_FILE)) {
    const provenancePath = path.join(readyDir, READY_PROVENANCE_FILE)
    const provenanceBytes = fs.readFileSync(provenancePath)
    if (sha256Bytes(provenanceBytes) !== manifest.artifacts[READY_PROVENANCE_FILE]) {
      throw new Error(`${READY_PROVENANCE_FILE} checksum mismatch`)
    }
    const provenance = parseJsonContent(provenanceBytes.toString('utf8'), provenancePath)
    if (
      provenance.schemaVersion !== READY_PROVENANCE_SCHEMA
      || provenance.analysisRequestId !== analysisRequestId
      || !['ready', 'partial_ready'].includes(provenance.terminalStatus)
      || provenance.partial !== (provenance.terminalStatus === 'partial_ready')
      || !Array.isArray(provenance.warnings)
      || provenance.warnings.some((warning) => typeof warning !== 'string')
      || !Array.isArray(provenance.failures)
    ) {
      throw new Error(`${READY_PROVENANCE_FILE} contract is invalid`)
    }
    provenanceStatus = 'verified'
    terminalStatus = provenance.terminalStatus
    partial = provenance.partial
    warnings = provenance.warnings
    failures = provenance.failures
    request = provenance.request
  }
  validateReadyRequest(request, analysisRequestId)

  return {
    descriptor: {
      analysisRequestId,
      storeRoot: path.dirname(readyRoot),
      readyManifestRef: `ready/${analysisRequestId}/dataset_manifest.json`,
      readyManifestFile: manifestPath,
      readyToken,
      artifacts: {
        'conversations_ready.json': `ready/${analysisRequestId}/conversations_ready.json`,
        'messages_ready.json': `ready/${analysisRequestId}/messages_ready.json`,
      },
      terminalStatus,
      partial,
      warnings,
      failures,
      request,
      provenanceStatus,
    },
  }
}

function loadReadyDataset({ readyManifestFile, readyToken }) {
  const prepared = prepareReadyManifestDescriptor(readyManifestFile, readyToken)
  const descriptor = prepared.descriptor

  const analysisRequestId = safeString(descriptor.analysisRequestId)
  if (
    analysisRequestId.length > 128
    || analysisRequestId.includes('..')
    || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(analysisRequestId)
  ) {
    throw new Error('Ready manifest has an invalid analysisRequestId')
  }
  validateReadyRequest(descriptor.request, analysisRequestId)
  const legacyProvenanceMissing = descriptor.provenanceStatus === 'legacy_missing'
  if (legacyProvenanceMissing) {
    if (
      descriptor.terminalStatus !== 'unknown'
      || descriptor.partial !== null
      || !Array.isArray(descriptor.warnings)
      || descriptor.warnings.length !== 0
    ) {
      throw new Error('legacy Ready provenance marker is invalid')
    }
  } else if (
    !['ready', 'partial_ready'].includes(descriptor.terminalStatus)
    || descriptor.partial !== (descriptor.terminalStatus === 'partial_ready')
    || !Array.isArray(descriptor.warnings)
    || descriptor.warnings.some((warning) => typeof warning !== 'string')
  ) {
    throw new Error('Ready provenance terminal status is invalid')
  }
  if (typeof descriptor.storeRoot !== 'string' || !path.isAbsolute(descriptor.storeRoot)) {
    throw new Error('Ready storeRoot must be an absolute path')
  }
  const storeRoot = path.resolve(descriptor.storeRoot)
  if (!fs.statSync(storeRoot).isDirectory()) {
    throw new Error('Ready storeRoot must be a directory')
  }
  const manifestRef = validateRelativeReadyRef(
    descriptor.readyManifestRef,
    analysisRequestId,
    'dataset_manifest.json',
  )
  const verifiedReadyToken = safeString(descriptor.readyToken)
  if (!/^sha256:[a-f0-9]{64}$/.test(verifiedReadyToken)) {
    throw new Error('Ready descriptor has an invalid readyToken')
  }

  const artifactRefs = descriptor.artifacts
  if (!artifactRefs || typeof artifactRefs !== 'object' || Array.isArray(artifactRefs)) {
    throw new Error('Ready descriptor must contain an artifacts object')
  }
  const expectedArtifactNames = ['conversations_ready.json', 'messages_ready.json']
  if (expectedArtifactNames.some((artifactName) => !Object.hasOwn(artifactRefs, artifactName))) {
    throw new Error('Ready descriptor must reference the conversations and messages Ready artifacts')
  }

  const manifestPath = resolveVerifiedReadyFile(storeRoot, manifestRef, 'Ready manifest')
  const manifestBytes = fs.readFileSync(manifestPath)
  if (sha256Bytes(manifestBytes) !== verifiedReadyToken) {
    throw new Error('readyToken does not match the exact DatasetManifest bytes')
  }
  const manifest = parseJsonContent(manifestBytes.toString('utf8'), manifestPath)
  if (!hasObjectKeys(
    manifest,
    ['schemaVersion', 'analysisRequestId', 'stagePlanChecksum', 'objectChecksums', 'artifacts'],
  )) {
    throw new Error('DatasetManifest is missing required fields')
  }
  if (manifest.schemaVersion !== 1) {
    throw new Error('DatasetManifest has an unsupported schemaVersion')
  }
  if (safeString(manifest.analysisRequestId) !== analysisRequestId) {
    throw new Error('DatasetManifest analysisRequestId does not match the Ready descriptor')
  }
  if (!manifest.artifacts || typeof manifest.artifacts !== 'object' || Array.isArray(manifest.artifacts)) {
    throw new Error('DatasetManifest must contain an artifacts object')
  }
  if (!/^sha256:[a-f0-9]{64}$/.test(safeString(manifest.stagePlanChecksum))) {
    throw new Error('DatasetManifest has an invalid stagePlanChecksum')
  }
  if (
    !manifest.objectChecksums
    || typeof manifest.objectChecksums !== 'object'
    || Array.isArray(manifest.objectChecksums)
    || Object.keys(manifest.objectChecksums).length === 0
    || Object.values(manifest.objectChecksums).some(
      (value) => !/^sha256:[a-f0-9]{64}$/.test(safeString(value)),
    )
  ) {
    throw new Error('DatasetManifest has invalid objectChecksums')
  }
  if (expectedArtifactNames.some((artifactName) => !Object.hasOwn(manifest.artifacts, artifactName))) {
    throw new Error('DatasetManifest must contain the conversations and messages Ready artifacts')
  }

  const resolvedArtifacts = {}
  const artifactBytes = {}
  for (const artifactName of expectedArtifactNames) {
    const artifactRef = validateRelativeReadyRef(
      artifactRefs[artifactName],
      analysisRequestId,
      artifactName,
    )
    const artifactPath = resolveVerifiedReadyFile(storeRoot, artifactRef, `Ready artifact ${artifactName}`)
    const expectedChecksum = safeString(manifest.artifacts[artifactName])
    if (!/^sha256:[a-f0-9]{64}$/.test(expectedChecksum)) {
      throw new Error(`DatasetManifest has an invalid checksum for ${artifactName}`)
    }
    const bytes = fs.readFileSync(artifactPath)
    if (sha256Bytes(bytes) !== expectedChecksum) {
      throw new Error(`Ready artifact ${artifactName} checksum mismatch`)
    }
    resolvedArtifacts[artifactName] = artifactPath
    artifactBytes[artifactName] = bytes
  }
  const conversationPayload = parseJsonContent(
    artifactBytes['conversations_ready.json'].toString('utf8'),
    resolvedArtifacts['conversations_ready.json'],
  )
  const messagePayload = parseJsonContent(
    artifactBytes['messages_ready.json'].toString('utf8'),
    resolvedArtifacts['messages_ready.json'],
  )
  if (
    conversationPayload.schemaVersion !== 'chat_analysis_conversations_ready_v1'
    || safeString(conversationPayload.analysisRequestId) !== analysisRequestId
  ) {
    throw new Error('conversations_ready.json identity or schemaVersion is invalid')
  }
  if (
    messagePayload.schemaVersion !== 'chat_analysis_messages_ready_v1'
    || safeString(messagePayload.analysisRequestId) !== analysisRequestId
  ) {
    throw new Error('messages_ready.json identity or schemaVersion is invalid')
  }
  if (!Array.isArray(conversationPayload.conversations)) {
    throw new Error('conversations_ready.json conversations must be an array')
  }
  if (!Array.isArray(messagePayload.conversations)) {
    throw new Error('messages_ready.json conversations must be an array')
  }
  if (
    conversationPayload.status !== 'ready'
    || messagePayload.status !== 'ready'
    || !conversationPayload.meta
    || typeof conversationPayload.meta !== 'object'
    || Array.isArray(conversationPayload.meta)
    || !messagePayload.meta
    || typeof messagePayload.meta !== 'object'
    || Array.isArray(messagePayload.meta)
  ) {
    throw new Error('Ready artifact status or meta is invalid')
  }
  validateReadyMeta(conversationPayload.meta, descriptor.request, 'conversations_ready.json')
  validateReadyMeta(messagePayload.meta, descriptor.request, 'messages_ready.json')
  validateReadyDiagnostics(conversationPayload, 'conversations_ready.json')
  validateReadyDiagnostics(messagePayload, 'messages_ready.json')
  const readyConversations = normalizePayload(conversationPayload, 'conversations')
  const readyMessageGroups = normalizePayload(messagePayload, 'conversations')
  const readyConversationIdCounts = requireReadyConversationIds(
    readyConversations,
    'conversations_ready.json conversations',
  )
  validateReadyConversations(readyConversations)
  const readyMessageIdCounts = requireReadyConversationIds(
    readyMessageGroups,
    'messages_ready.json conversations',
  )
  for (const [conversationId, messageCount] of readyMessageIdCounts) {
    const conversationCount = readyConversationIdCounts.get(conversationId) || 0
    if (conversationCount === 0) {
      throw new Error(
        `messages_ready.json conversationId ${conversationId} is absent from conversations_ready.json`,
      )
    }
    if (messageCount > conversationCount) {
      throw new Error(
        `messages_ready.json conversationId ${conversationId} occurs more times than in conversations_ready.json`,
      )
    }
  }
  for (let index = 0; index < readyMessageGroups.length; index += 1) {
    const group = readyMessageGroups[index]
    if (!readyConversationIdCounts.has(group.conversationId)) {
      throw new Error(
        `messages_ready.json conversationId ${group.conversationId} is absent from conversations_ready.json`,
      )
    }
    if (!Array.isArray(group.messages)) {
      throw new Error(`messages_ready.json conversations[${index}].messages must be an array`)
    }
    for (let messageIndex = 0; messageIndex < group.messages.length; messageIndex += 1) {
      const message = group.messages[messageIndex]
      if (!message || typeof message !== 'object' || Array.isArray(message)) {
        throw new Error(
          `messages_ready.json conversations[${index}].messages[${messageIndex}] must be an object`,
        )
      }
      for (const field of ['content', 'text']) {
        if (message[field] !== undefined && typeof message[field] !== 'string') {
          throw new Error(
            `messages_ready.json conversations[${index}].messages[${messageIndex}].${field} must be a string`,
          )
        }
      }
      if (Object.hasOwn(message, 'content')) {
        if (typeof message.content !== 'string') {
          throw new Error(
            `messages_ready.json conversations[${index}].messages[${messageIndex}].content must be a string`,
          )
        }
      } else if (!Object.hasOwn(message, 'text') || typeof message.text !== 'string') {
        throw new Error(
          `messages_ready.json conversations[${index}].messages[${messageIndex}] must contain string content or legacy text`,
        )
      }
      for (const field of ['from', 'senderRole', 'time']) {
        if (
          !Object.hasOwn(message, field)
          || typeof message[field] !== 'string'
          || !message[field].trim()
        ) {
          throw new Error(
            `messages_ready.json conversations[${index}].messages[${messageIndex}].${field} must be a non-empty string`,
          )
        }
      }
      if (!['buyer', 'seller', 'unknown'].includes(message.from)) {
        throw new Error(
          `messages_ready.json conversations[${index}].messages[${messageIndex}].from must be buyer, seller, or unknown`,
        )
      }
      if (!['buyer', 'seller'].includes(message.senderRole)) {
        throw new Error(
          `messages_ready.json conversations[${index}].messages[${messageIndex}].senderRole must be buyer or seller`,
        )
      }
      if (message.from !== 'unknown' && message.from !== message.senderRole) {
        throw new Error(
          `messages_ready.json conversations[${index}].messages[${messageIndex}] from and senderRole must match`,
        )
      }
    }
  }
  const readyMessageCount = readyMessageGroups.reduce(
    (sum, group) => sum + asArray(group && group.messages).length,
    0,
  )
  if (
    requireReadyCount(
      conversationPayload.meta,
      'totalConversations',
      'conversations_ready.json meta',
    ) !== readyConversations.length
    || requireReadyCount(
      messagePayload.meta,
      'totalConversations',
      'messages_ready.json meta',
    ) !== readyMessageGroups.length
    || requireReadyCount(
      messagePayload.meta,
      'totalMessages',
      'messages_ready.json meta',
    ) !== readyMessageCount
  ) {
    throw new Error('Ready artifact metadata counts do not match the actual arrays')
  }
  return {
    analysisRequestId,
    descriptor,
    readyManifestFile: descriptor.readyManifestFile || manifestPath,
    provenanceStatus: descriptor.provenanceStatus,
    conversationFile: resolvedArtifacts['conversations_ready.json'],
    conversationPayload,
    conversationRef: artifactRefs['conversations_ready.json'],
    conversationSha256: sha256Bytes(artifactBytes['conversations_ready.json']).slice('sha256:'.length),
    messageFile: resolvedArtifacts['messages_ready.json'],
    messagePayload,
    messageRef: artifactRefs['messages_ready.json'],
    messageSha256: sha256Bytes(artifactBytes['messages_ready.json']).slice('sha256:'.length),
  }
}

function truncate(value, limit) {
  const text = compactString(value)
  return text.length > limit ? `${text.slice(0, limit - 1)}...` : text
}

function normalizeMessageTime(value, timezone) {
  const time = safeString(value)
  if (!time || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(time)) return time
  if (timezone === 'Asia/Shanghai') {
    return `${time.replace(' ', 'T')}+08:00`
  }
  return time
}

function normalizeMessageConversations(payload) {
  const meta = payload && payload.meta && typeof payload.meta === 'object' ? payload.meta : {}
  const timeRange = meta.timeRange && typeof meta.timeRange === 'object' ? meta.timeRange : {}
  const timezone = safeString(timeRange.timezone || meta.timezone || 'Asia/Shanghai') || 'Asia/Shanghai'
  return normalizePayload(payload, 'conversations').map((group) => ({
    ...group,
    conversationId: safeString(group && group.conversationId),
    messages: asArray(group && group.messages).map((message) => {
      const content = message && message.content !== undefined
        ? safeString(message.content)
        : safeString(message && message.text)
      const senderRole = ['buyer', 'seller'].includes(message && message.senderRole)
        ? message.senderRole
        : safeString(message && message.from)
      const parsedContent = parseMessageContent(content)
      return {
        ...message,
        content,
        text: content,
        from: senderRole,
        senderRole,
        messageKind: parsedContent.kind,
        intentText: parsedContent.intentText,
        matchText: parsedContent.matchText,
        productNames: parsedContent.productNames,
        time: normalizeMessageTime(message && message.time, timezone),
      }
    }),
  }))
}

function getContactKey(conversation) {
  return safeString(
    conversation.contactAliId
    || conversation.contactName
    || conversation.conversationId
  )
}

function buildConversationSubjectKeys(conversations) {
  const keys = new Map()
  conversations.forEach((conversation, index) => {
    if (!conversation || typeof conversation !== 'object' || Array.isArray(conversation)) return
    const material = [
      'chat-analysis-subject/v1',
      String(index),
      safeString(conversation.conversationId),
      safeString(conversation.contactAliId),
    ].join('\u0000')
    keys.set(
      conversation,
      crypto.createHash('sha256').update(material, 'utf8').digest('hex').slice(0, 24),
    )
  })
  return keys
}

function getContactName(conversation) {
  return safeString(
    conversation.contactName
    || conversation.displayName
    || conversation.customerBuyerName
    || 'UNKNOWN'
  ) || 'UNKNOWN'
}

function getCountry(conversation) {
  return safeString(conversation.country || conversation.contactCountry || 'UNKNOWN') || 'UNKNOWN'
}

function getUnreadCount(conversation) {
  return Number(conversation.unreadMessageCount || 0)
}

function countCountries(conversations) {
  const byCountry = new Map()
  for (const conversation of conversations) {
    const country = getCountry(conversation)
    const current = byCountry.get(country) || { country, conversations: 0, buyers: new Set() }
    current.conversations += 1
    const buyer = getContactKey(conversation)
    if (buyer) current.buyers.add(buyer)
    byCountry.set(country, current)
  }

  return [...byCountry.values()]
    .map((item) => ({
      country: item.country,
      conversations: item.conversations,
      buyers: item.buyers.size,
    }))
    .sort((a, b) => b.conversations - a.conversations || a.country.localeCompare(b.country))
}

function pairConversationsAndMessageGroups(conversations, messageConversations) {
  const conversationQueues = new Map()
  for (const conversation of conversations) {
    const id = safeString(conversation.conversationId)
    if (!id) continue
    const queue = conversationQueues.get(id) || []
    queue.push(conversation)
    conversationQueues.set(id, queue)
  }
  const conversationCounts = new Map(
    [...conversationQueues].map(([id, queue]) => [id, queue.length]),
  )
  const messageCounts = new Map()
  for (const messageGroup of messageConversations) {
    const id = safeString(messageGroup.conversationId)
    messageCounts.set(id, (messageCounts.get(id) || 0) + 1)
  }

  const messageGroupByConversation = new Map()
  const conversationByMessageGroup = new Map()
  const ambiguousMessageGroups = []
  const unmatchedMessageGroups = []
  for (const messageGroup of messageConversations) {
    const id = safeString(messageGroup.conversationId)
    const queue = conversationQueues.get(id)
    const conversationCount = conversationCounts.get(id) || 0
    const canPairByOccurrence = conversationCount === 1
      || (messageCounts.get(id) > 0 && messageCounts.get(id) === conversationCount)
    if (queue && queue.length > 0 && !canPairByOccurrence) {
      ambiguousMessageGroups.push(messageGroup)
      continue
    }
    const conversation = queue && queue.length > 0 ? queue.shift() : null
    if (!conversation) {
      unmatchedMessageGroups.push(messageGroup)
      continue
    }
    messageGroupByConversation.set(conversation, messageGroup)
    conversationByMessageGroup.set(messageGroup, conversation)
  }

  return {
    ambiguousMessageGroups,
    conversationByMessageGroup,
    joinedConversations: conversations.map((conversation) => ({
      conversation,
      messageGroup: messageGroupByConversation.get(conversation) || null,
    })),
    unmatchedMessageGroups,
  }
}

function maybeNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function collectMetaMismatches(pairs) {
  return pairs
    .map(({ field, declared, actual }) => ({
      field,
      declared: maybeNumber(declared),
      actual,
    }))
    .filter((item) => item.declared !== null && item.declared !== item.actual)
}

function normalizeProductName(productName) {
  return compactString(productName)
    .replace(/^["']+|["']+$/g, '')
    .replace(/\s+for$/i, '')
    .replace(/[.;,]+$/g, '')
    .slice(0, 180)
}

function extractLabeledValue(text, labelPatterns, terminatorPatterns = []) {
  for (const labelPattern of labelPatterns) {
    const match = labelPattern.exec(text)
    if (!match) continue
    const rest = text.slice(match.index + match[0].length)
    let end = rest.length
    for (const terminatorPattern of terminatorPatterns) {
      const terminator = terminatorPattern.exec(rest)
      if (terminator && terminator.index < end) end = terminator.index
    }
    return compactString(rest.slice(0, end))
  }
  return ''
}

function stripUrls(text) {
  return safeString(text).replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ')
}

function parseMessageContent(value) {
  const text = safeString(value)
  if (PLATFORM_CARD_RE.test(text)) {
    return {
      kind: 'platform_card',
      intentText: '',
      matchText: '',
      productNames: [],
    }
  }

  const isInquiryCard = (
    INQUIRY_CARD_PREFIX_RE.test(text)
    || (INQUIRY_CARD_HINT_RE.test(text) && INQUIRY_NOTE_METADATA_RE.test(text))
  )
  const isProductCard = (
    !isInquiryCard
    && (
      PRODUCT_CARD_PREFIX_RE.test(text)
      || (PRODUCT_CARD_HINT_RE.test(text) && PRODUCT_METADATA_RE.test(text))
    )
  )
  if (isInquiryCard || isProductCard) {
    const productName = extractLabeledValue(
      text,
      [
        /\bproduct[\s_-]*name\s*(?:(?:is)\b|[:=])\s*/i,
        /\b(?:the\s+)?product\s*(?:(?:is)\b|[:=])\s*/i,
      ],
      [
        /\s*[;,，；。.]\s*(?:the\s+)?note\s+of\s+(?:the\s+)?buyer/i,
        /\s*[;,，；。.]\s*buyer(?:'s|’s)?[\s_-]*inquir(?:y|ies)[\s_-]*note\b/i,
        /\s*[;,，；。.]\s*inquir(?:y|ies)[\s_-]*note\b/i,
        /\s*,\s*priced?\s+at\b/i,
        /\s*,\s*with\s+(?:a\s+)?minimum\s+order\b/i,
        /\s*[;,，；。.]\s*(?:product|inquiry)[\s_-]*id\b/i,
      ],
    )
    const normalizedProductName = normalizeProductName(productName)
    const note = isInquiryCard
      ? extractLabeledValue(
          text,
          [
            /(?:the\s+)?note\s+of\s+(?:the\s+)?buyer(?:'s|’s)?\s+inquir(?:y|ies)\s*(?:(?:is)\b|[:=])\s*/i,
            /buyer(?:'s|’s)?[\s_-]*inquir(?:y|ies)[\s_-]*note\s*(?:(?:is)\b|[:=])\s*/i,
            /\binquir(?:y|ies)[\s_-]*note\s*(?:(?:is)\b|[:=])\s*/i,
          ],
          [
            /\s*[;,，；。.]\s*(?:product|inquiry)[\s_-]*id\b/i,
            /\s*[;,，；。.]\s*product[\s_-]*name\b/i,
          ],
        ).replace(/[;；]\s*$/, '')
      : ''
    return {
      kind: isInquiryCard ? 'inquiry_card' : 'product_card',
      intentText: note,
      matchText: compactString(stripUrls(note)),
      productNames: normalizedProductName ? [normalizedProductName] : [],
    }
  }

  const intentText = compactString(text)
  return {
    kind: 'plain',
    intentText,
    matchText: compactString(stripUrls(intentText)),
    productNames: [],
  }
}

function messageIntentText(message) {
  if (message && typeof message.intentText === 'string') return message.intentText
  return parseMessageContent(message && message.text).intentText
}

function messageMatchText(message) {
  if (message && typeof message.matchText === 'string') return message.matchText
  return parseMessageContent(message && message.text).matchText
}

function messageProductNames(message) {
  if (message && Array.isArray(message.productNames)) return message.productNames
  return parseMessageContent(message && message.text).productNames
}

function countMessageSignals(messageConversations) {
  let buyerAskedPhotoVideo = 0
  let sellerMentionedManager = 0
  let bothPhotoVideoAndManager = 0
  const examples = []

  for (const conversation of messageConversations) {
    const messages = asArray(conversation.messages)
    const buyerAsked = messages.some((message) => message.from === 'buyer' && PHOTO_VIDEO_RE.test(messageMatchText(message)))
    const sellerManager = messages.some((message) => message.from === 'seller' && MANAGER_RE.test(messageMatchText(message)))
    if (buyerAsked) buyerAskedPhotoVideo += 1
    if (sellerManager) sellerMentionedManager += 1
    if (buyerAsked && sellerManager) {
      bothPhotoVideoAndManager += 1
      if (examples.length < 8) {
        examples.push({
          conversationId: conversation.conversationId,
          samples: messages
            .filter((message) => PHOTO_VIDEO_RE.test(messageMatchText(message)) || MANAGER_RE.test(messageMatchText(message)))
            .slice(-4)
            .map((message) => ({
              from: message.from,
              time: message.time,
              text: messageIntentText(message).slice(0, 240),
            })),
        })
      }
    }
  }

  return {
    buyerAskedPhotoVideo,
    sellerMentionedManager,
    bothPhotoVideoAndManager,
    examples,
  }
}

function collectProductSignals(messageConversations, conversationByMessageGroup, limit = 10) {
  const byProduct = new Map()

  for (const messageConversation of messageConversations) {
    const conversation = conversationByMessageGroup.get(messageConversation) || messageConversation
    const country = getCountry(conversation)
    const contactName = getContactName(conversation)
    const productsInConversation = new Set()

    for (const message of asArray(messageConversation.messages)) {
      for (const productName of messageProductNames(message)) {
        const key = productName.toLowerCase()
        const current = byProduct.get(key) || {
          product_name: productName,
          conversation_mentions: 0,
          message_mentions: 0,
          buyer_message_mentions: 0,
          countries: new Set(),
          buyers: new Set(),
          examples: [],
        }
        current.message_mentions += 1
        if (message.from === 'buyer') current.buyer_message_mentions += 1
        if (country) current.countries.add(country)
        const buyer = getContactKey(conversation)
        if (buyer) current.buyers.add(buyer)
        if (current.examples.length < 3) {
          current.examples.push({
            contactName,
            country,
            from: safeString(message.from || 'unknown') || 'unknown',
            time: safeString(message.time || ''),
            text: truncate(message.text, 220),
          })
        }
        byProduct.set(key, current)
        productsInConversation.add(key)
      }
    }

    for (const key of productsInConversation) {
      const current = byProduct.get(key)
      current.conversation_mentions += 1
    }
  }

  return [...byProduct.values()]
    .map((item) => ({
      product_name: item.product_name,
      conversation_mentions: item.conversation_mentions,
      message_mentions: item.message_mentions,
      buyer_message_mentions: item.buyer_message_mentions,
      unique_buyers: item.buyers.size,
      countries: [...item.countries].sort(),
      examples: item.examples,
    }))
    .sort((a, b) => (
      b.conversation_mentions - a.conversation_mentions
      || b.buyer_message_mentions - a.buyer_message_mentions
      || b.message_mentions - a.message_mentions
      || a.product_name.localeCompare(b.product_name)
    ))
    .slice(0, limit)
}

function addBuyerSignal(signals, key, label, score, dimension = 'intent') {
  signals.push({ key, label, score, dimension })
}

function recommendedActionForSignals(signalKeys) {
  if (signalKeys.includes('negative_feedback')) return 'Recover manually and answer the blocked request with concrete media or status.'
  if (signalKeys.includes('payment')) return 'Confirm supported payment method and provide the next order step.'
  if (signalKeys.includes('price_or_quote') || signalKeys.includes('quantity_or_order')) return 'Provide a concrete quote including product price, MOQ, shipping, and delivery time.'
  if (signalKeys.includes('photo_video')) return 'Send real photos/video or explain exact availability time.'
  if (signalKeys.includes('catalog')) return 'Share the relevant catalog or curated product options.'
  return 'Follow up with a specific product recommendation and one clear next question.'
}

function hasPrioritySignalText(text) {
  return (
    PRICE_RE.test(text)
    || SAMPLE_RE.test(text)
    || QUANTITY_RE.test(text)
    || PAYMENT_RE.test(text)
    || SHIPPING_RE.test(text)
    || CATALOG_RE.test(text)
    || INTEREST_RE.test(text)
    || PHOTO_VIDEO_RE.test(text)
    || NEGATIVE_RE.test(text)
  )
}

function classifyBuyerIntent(signalKeys) {
  if (signalKeys.some((key) => (
    key === 'price_or_quote'
    || key === 'sample'
    || key === 'quantity_or_order'
    || key === 'payment'
  ))) return 'high'
  if (signalKeys.some((key) => (
    key === 'shipping'
    || key === 'catalog'
    || key === 'interest'
    || key === 'photo_video'
  ))) return 'medium'
  return 'low'
}

function classifyPriority(score, buyerIntent, followUpUrgencyScore) {
  if (buyerIntent === 'high' || followUpUrgencyScore >= 35 || score >= 75) return 'high'
  if (buyerIntent === 'medium' || followUpUrgencyScore > 0 || score >= 35) return 'medium'
  return 'low'
}

function priorityRank(priority) {
  if (priority === 'high') return 3
  if (priority === 'medium') return 2
  return 1
}

function selectBuyerEvidenceMessage(buyerMessages) {
  for (let index = buyerMessages.length - 1; index >= 0; index -= 1) {
    const message = buyerMessages[index]
    const intentText = messageIntentText(message)
    if (compactString(intentText) && hasPrioritySignalText(messageMatchText(message))) {
      return { message, text: intentText }
    }
  }

  for (let index = buyerMessages.length - 1; index >= 0; index -= 1) {
    const message = buyerMessages[index]
    const intentText = messageIntentText(message)
    if (compactString(intentText)) {
      return { message, text: intentText }
    }
  }

  return null
}

function collectBuyerPrioritySignals(
  messageConversations,
  conversationByMessageGroup,
  subjectKeyByConversation,
  limit = 12,
) {
  const rows = []

  for (const messageConversation of messageConversations) {
    const conversation = conversationByMessageGroup.get(messageConversation) || messageConversation
    const messages = asArray(messageConversation.messages)
    const buyerMessages = messages.filter((message) => message.from === 'buyer')
    const sellerMessages = messages.filter((message) => message.from === 'seller')
    const buyerTextMessages = buyerMessages.filter((message) => compactString(messageIntentText(message)))
    const buyerText = buyerMessages.map((message) => messageMatchText(message)).join('\n')
    const sellerText = sellerMessages.map((message) => messageMatchText(message)).join('\n')
    const productNames = [...new Set(buyerMessages.flatMap((message) => messageProductNames(message)))]
    const signals = []

    if (PRICE_RE.test(buyerText)) addBuyerSignal(signals, 'price_or_quote', 'price/quote', 30)
    if (SAMPLE_RE.test(buyerText)) addBuyerSignal(signals, 'sample', 'sample', 25)
    if (QUANTITY_RE.test(buyerText)) addBuyerSignal(signals, 'quantity_or_order', 'quantity/order', 30)
    if (PAYMENT_RE.test(buyerText)) addBuyerSignal(signals, 'payment', 'payment', 40)
    if (SHIPPING_RE.test(buyerText)) addBuyerSignal(signals, 'shipping', 'shipping', 20)
    if (CATALOG_RE.test(buyerText)) addBuyerSignal(signals, 'catalog', 'catalog', 10)
    if (INTEREST_RE.test(buyerText)) addBuyerSignal(signals, 'interest', 'interest', 15)
    if (PHOTO_VIDEO_RE.test(buyerText)) addBuyerSignal(signals, 'photo_video', 'photo/video request', 12)
    if (NEGATIVE_RE.test(buyerText)) addBuyerSignal(signals, 'negative_feedback', 'negative feedback', 35, 'urgency')
    if (MANAGER_RE.test(sellerText)) addBuyerSignal(signals, 'seller_manager_handoff', 'seller manager handoff', 8, 'urgency')

    const unreadMessageCount = getUnreadCount(conversation)
    const signalKeys = signals.map((signal) => signal.key)
    const buyerIntentScore = signals
      .filter((signal) => signal.dimension === 'intent')
      .reduce((sum, signal) => sum + signal.score, 0)
    const followUpUrgencyScore = (
      signals
        .filter((signal) => signal.dimension === 'urgency')
        .reduce((sum, signal) => sum + signal.score, 0)
      + Math.min(20, unreadMessageCount * 2)
    )
    const engagementScore = buyerTextMessages.length >= 6
      ? 15
      : buyerTextMessages.length >= 3
        ? 8
        : 0
    const priorityScore = buyerIntentScore + followUpUrgencyScore + engagementScore
    if (priorityScore <= 0) continue

    const buyerIntent = classifyBuyerIntent(signalKeys)
    const latestBuyerMessage = buyerMessages[buyerMessages.length - 1]
    const evidenceBuyerMessage = selectBuyerEvidenceMessage(buyerMessages)

    rows.push({
      subjectKey: subjectKeyByConversation.get(conversation) || '',
      contactName: getContactName(conversation),
      country: getCountry(conversation),
      contactLevel: safeString(conversation.contactLevel || 'UNKNOWN') || 'UNKNOWN',
      unreadMessageCount,
      merchantUnreadMessageCount: unreadMessageCount,
      messageCount: messages.length,
      buyerMessageCount: buyerMessages.length,
      buyerTextMessageCount: buyerTextMessages.length,
      buyerIntentScore,
      followUpUrgencyScore,
      engagementScore,
      priorityScore,
      score: priorityScore,
      intent: buyerIntent,
      priority: classifyPriority(priorityScore, buyerIntent, followUpUrgencyScore),
      signals: signals.map((signal) => signal.label),
      intentSignals: signals
        .filter((signal) => signal.dimension === 'intent')
        .map((signal) => signal.label),
      urgencySignals: signals
        .filter((signal) => signal.dimension === 'urgency')
        .map((signal) => signal.label),
      products: productNames.slice(0, 3),
      latestBuyerTime: latestBuyerMessage ? safeString(latestBuyerMessage.time || '') : '',
      latestBuyerMessage: latestBuyerMessage ? truncate(latestBuyerMessage.text, 180) : '',
      evidenceBuyerTime: evidenceBuyerMessage ? safeString(evidenceBuyerMessage.message.time || '') : '',
      evidenceBuyerMessage: evidenceBuyerMessage ? truncate(evidenceBuyerMessage.text, 180) : '',
      recommendedAction: recommendedActionForSignals(signalKeys),
    })
  }

  return rows
    .sort((a, b) => (
      priorityRank(b.priority) - priorityRank(a.priority)
      || b.priorityScore - a.priorityScore
      || b.unreadMessageCount - a.unreadMessageCount
      || a.contactName.localeCompare(b.contactName)
    ))
    .slice(0, limit)
}

function topUnreadContacts(conversations, subjectKeyByConversation, limit = 10) {
  return conversations
    .filter((conversation) => getUnreadCount(conversation) > 0)
    .map((conversation) => ({
      subjectKey: subjectKeyByConversation.get(conversation) || '',
      contactName: getContactName(conversation),
      country: getCountry(conversation),
      contactLevel: safeString(conversation.contactLevel || 'UNKNOWN') || 'UNKNOWN',
      unreadMessageCount: getUnreadCount(conversation),
      merchantUnreadMessageCount: getUnreadCount(conversation),
      hasUnread: Boolean(conversation.hasUnread || getUnreadCount(conversation) > 0),
    }))
    .sort((a, b) => b.unreadMessageCount - a.unreadMessageCount || a.contactName.localeCompare(b.contactName))
    .slice(0, limit)
}

function roundPercent(numerator, denominator) {
  if (!denominator) return 0
  return Math.round((numerator / denominator) * 100)
}

function buildFacts({
  conversationFile,
  messageFile,
  readyManifestFile = '',
  readyManifestRef = '',
  readyToken = '',
  conversationSourceRef = '',
  messageSourceRef = '',
  readyProvenance = null,
  verifiedConversationPayload = null,
  verifiedMessagePayload = null,
  verifiedConversationSha256 = '',
  verifiedMessageSha256 = '',
}) {
  if (!conversationFile || !messageFile) {
    throw new Error('conversationFile and messageFile are required')
  }

  const conversationPayload = verifiedConversationPayload || readJson(conversationFile)
  const messagePayload = verifiedMessagePayload || readJson(messageFile)
  const conversations = normalizePayload(conversationPayload, 'conversations')
  const subjectKeyByConversation = buildConversationSubjectKeys(conversations)
  const messageConversations = normalizeMessageConversations(messagePayload)
  // The current Ready producer emits both artifacts in the same
  // accountID+conversationID order, while legacy message groups contain only
  // conversationId. Pair equal IDs by their stable occurrence order so
  // cross-account duplicates retain the correct buyer and seller metadata.
  const {
    ambiguousMessageGroups,
    conversationByMessageGroup,
    joinedConversations,
    unmatchedMessageGroups,
  } = pairConversationsAndMessageGroups(conversations, messageConversations)
  const conversationsWithMessages = joinedConversations
    .filter(({ messageGroup }) => messageGroup && asArray(messageGroup.messages).length > 0)
    .map(({ conversation }) => conversation)
  const conversationsWithoutMessages = joinedConversations
    .filter(({ messageGroup }) => !messageGroup || asArray(messageGroup.messages).length === 0)
    .map(({ conversation }) => conversation)
  const unmatchedMessageConversationIds = unmatchedMessageGroups
    .map((conversation) => safeString(conversation.conversationId))
    .filter(Boolean)
  const ambiguousMessageConversationIds = [
    ...new Set(
      ambiguousMessageGroups
        .map((conversation) => safeString(conversation.conversationId))
        .filter(Boolean),
    ),
  ]
  const totalMessages = messageConversations.reduce((sum, conversation) => sum + asArray(conversation.messages).length, 0)
  const messageSignals = countMessageSignals(messageConversations)
  const meta = messagePayload.meta || {}
  const conversationMeta = conversationPayload.meta || {}
  const messageTimeRange = meta.timeRange && typeof meta.timeRange === 'object' ? meta.timeRange : {}
  const conversationTimeRange = conversationMeta.timeRange && typeof conversationMeta.timeRange === 'object'
    ? conversationMeta.timeRange
    : {}
  const activeConversationCount = messageConversations.filter(
    (conversation) => asArray(conversation.messages).length > 0,
  ).length
  const metadataMismatches = collectMetaMismatches([
    ...(meta.totalConversations !== undefined
      ? [{
          field: 'message.meta.totalConversations',
          declared: meta.totalConversations,
          actual: messageConversations.length,
        }]
      : [{
          field: 'message.meta.totalInputConversations',
          declared: meta.totalInputConversations,
          actual: conversations.length,
        }]),
    { field: 'conversation.meta.totalConversations', declared: conversationMeta.totalConversations, actual: conversations.length },
    {
      field: 'message.meta.totalConversationsWithMessages',
      declared: meta.totalConversationsWithMessages,
      actual: activeConversationCount,
    },
    { field: 'message.meta.totalMessages', declared: meta.totalMessages, actual: totalMessages },
  ])
  const provenanceStatus = safeString(
    readyProvenance && readyProvenance.provenanceStatus,
  )
  const hasReadyProvenance = Boolean(readyProvenance) && provenanceStatus !== 'legacy_missing'
  const sourceFailures = hasReadyProvenance
    ? asArray(readyProvenance.failures)
    : [
        ...asArray(conversationPayload.failures),
        ...asArray(messagePayload.failures),
      ]
  const sourceWarnings = [
    ...asArray(conversationPayload.warnings),
    ...asArray(messagePayload.warnings),
  ]
  const blockingWarnings = asArray(readyProvenance && readyProvenance.warnings)
    .filter((warning) => typeof warning === 'string')
  const readyPartial = readyProvenance ? readyProvenance.partial : false
  const provenanceMissing = provenanceStatus === 'legacy_missing'
  // Raw conversation IDs stay in the private diagnostic fields below. Public
  // warnings expose counts only so renderer output cannot disclose host IDs.
  const coverageWarnings = [
    ...metadataMismatches.map((item) => `${item.field}=${item.declared} but actual=${item.actual}`),
    ...(unmatchedMessageGroups.length > 0
      ? [`Messages contain ${unmatchedMessageGroups.length} conversation group(s) with no matching source conversation`]
      : []),
    ...(ambiguousMessageGroups.length > 0
      ? [`Messages contain ${ambiguousMessageGroups.length} conversation group(s) that cannot be matched to a seller account unambiguously`]
      : []),
    ...(sourceFailures.length > 0 ? [`Ready data reports ${sourceFailures.length} failed work item(s)`] : []),
    ...sourceFailures.map((failure, index) => `Ready failure reason: ${summarizeReadyFailure(failure, index)}`),
    ...(sourceWarnings.length > 0 ? [`Ready data reports ${sourceWarnings.length} warning(s)`] : []),
    ...(readyPartial === true ? ['Ready download completed as partial_ready; results cover successful work items only'] : []),
    ...(provenanceMissing ? ['Legacy Ready data has no manifest-bound provenance; completeness is unknown'] : []),
    ...blockingWarnings,
  ]

  return {
    schema_version: 'chat-analysis-store-facts/v1',
    generated_at: new Date().toISOString(),
    analysis_request_id: safeString(
      messagePayload.analysisRequestId
      || conversationPayload.analysisRequestId,
    ),
    coverage: {
      status: coverageWarnings.length > 0 ? 'partial' : 'complete',
      terminal_status: readyProvenance && readyProvenance.terminalStatus || '',
      partial: readyPartial,
      warnings: coverageWarnings,
      metadata_mismatches: metadataMismatches,
      unmatched_message_conversation_count: unmatchedMessageGroups.length,
      unmatched_message_conversation_ids: unmatchedMessageConversationIds,
      ambiguous_message_conversation_count: ambiguousMessageGroups.length,
      ambiguous_message_conversation_ids: ambiguousMessageConversationIds,
      conversations_without_messages: conversationsWithoutMessages.length,
      source_failure_count: sourceFailures.length,
      source_warning_count: sourceWarnings.length,
      blocking_warning_count: blockingWarnings.length,
      provenance_status: provenanceStatus,
    },
    sources: {
      conversation_file: conversationSourceRef || path.resolve(conversationFile),
      conversation_sha256: verifiedConversationSha256 || sha256File(conversationFile),
      message_file: messageSourceRef || path.resolve(messageFile),
      message_sha256: verifiedMessageSha256 || sha256File(messageFile),
      ready_manifest_ref: readyManifestRef,
      ready_token: readyToken,
    },
    scope: meta.scope || conversationMeta.scope || '',
    date_range: {
      start_date: messageTimeRange.startDate || meta.startDate || conversationTimeRange.startDate || conversationMeta.startDate || '',
      end_date: messageTimeRange.endDate || meta.endDate || conversationTimeRange.endDate || conversationMeta.endDate || '',
      timezone: messageTimeRange.timezone || meta.timezone || conversationTimeRange.timezone || conversationMeta.timezone || 'Asia/Shanghai',
    },
    account_scope: {
      total_accounts: Number(
        conversationMeta.totalAccounts
        || asArray(conversationMeta.scope && conversationMeta.scope.accountIds).length
        || asArray(meta.scope && meta.scope.accountIds).length
        || 0
      ),
      accounts: asArray(
        conversationMeta.accounts
        || (conversationMeta.scope && conversationMeta.scope.accountIds)
        || (meta.scope && meta.scope.accountIds)
      ).map(safeString),
      succeeded_accounts: asArray(conversationMeta.succeededAccounts),
      failed_accounts: Number(conversationMeta.totalFailedAccounts || 0),
      failure_ratio: Number(conversationMeta.failureRatio || 0),
    },
    totals: {
      total_input_conversations: conversations.length,
      total_conversations: conversations.length,
      total_conversations_with_messages: activeConversationCount,
      total_messages: totalMessages,
      total_parts: Number(meta.totalParts || 0),
      failed_parts: asArray(meta.parts).filter((part) => part && part.status === 'failed').length,
    },
    country_distribution_all_conversations: countCountries(conversations),
    country_distribution_with_messages: countCountries(conversationsWithMessages),
    message_signals: {
      buyer_asked_photo_video_conversations: messageSignals.buyerAskedPhotoVideo,
      buyer_asked_photo_video_pct_of_message_conversations: roundPercent(messageSignals.buyerAskedPhotoVideo, activeConversationCount),
      seller_mentioned_manager_conversations: messageSignals.sellerMentionedManager,
      seller_mentioned_manager_pct_of_message_conversations: roundPercent(messageSignals.sellerMentionedManager, activeConversationCount),
      both_photo_video_and_manager_conversations: messageSignals.bothPhotoVideoAndManager,
      both_photo_video_and_manager_pct_of_message_conversations: roundPercent(messageSignals.bothPhotoVideoAndManager, activeConversationCount),
      examples: messageSignals.examples,
    },
    product_signals: collectProductSignals(messageConversations, conversationByMessageGroup),
    buyer_priority_signals: collectBuyerPrioritySignals(
      messageConversations,
      conversationByMessageGroup,
      subjectKeyByConversation,
    ),
    top_unread_contacts: topUnreadContacts(conversations, subjectKeyByConversation),
  }
}

function markdownCell(value) {
  if (Array.isArray(value)) return value.map((item) => safeString(item)).join(', ')
  return safeString(value).replace(/\n/g, ' ').replace(/\|/g, '\\|')
}

function markdownTable(rows, columns) {
  const header = `| ${columns.map((column) => column.title).join(' | ')} |`
  const divider = `| ${columns.map(() => '---').join(' | ')} |`
  const body = rows.map((row) => `| ${columns.map((column) => markdownCell(row[column.key])).join(' | ')} |`)
  return [header, divider, ...body].join('\n')
}

function renderMarkdown(facts) {
  const totals = facts.totals
  const messageSignals = facts.message_signals
  const lines = []
  lines.push('# Store Analysis Facts')
  lines.push('')
  lines.push('These facts are computed deterministically from the source JSON files. Use these exact counts in the report; do not recompute country distribution or total counts from compact markdown.')
  lines.push('')
  lines.push('## Scope')
  lines.push('')
  lines.push(`- Date range: ${facts.date_range.start_date} to ${facts.date_range.end_date}`)
  lines.push(`- Timezone: ${facts.date_range.timezone || 'Asia/Shanghai'}`)
  lines.push(`- Scope: ${typeof facts.scope === 'string' ? (facts.scope || 'unknown') : JSON.stringify(facts.scope)}`)
  lines.push(`- Accounts: ${facts.account_scope.total_accounts}`)
  lines.push(`- Total conversations: ${totals.total_conversations}`)
  lines.push(`- Conversations included for message fetch: ${totals.total_input_conversations}`)
  lines.push(`- Conversations with messages: ${totals.total_conversations_with_messages}`)
  lines.push(`- Conversations without messages: ${facts.coverage.conversations_without_messages}`)
  lines.push(`- Total messages: ${totals.total_messages}`)
  lines.push(`- Failed accounts: ${facts.account_scope.failed_accounts}`)
  lines.push(`- Failed message parts: ${totals.failed_parts}`)
  lines.push(`- Coverage status: ${facts.coverage && facts.coverage.status || 'unknown'}`)
  if (facts.coverage && Array.isArray(facts.coverage.warnings) && facts.coverage.warnings.length > 0) {
    lines.push('')
    lines.push('### Coverage Warnings')
    lines.push('')
    for (const warning of facts.coverage.warnings) lines.push(`- ${warning}`)
  }
  lines.push('')
  lines.push('## Country Distribution - All Conversations')
  lines.push('')
  lines.push(markdownTable(facts.country_distribution_all_conversations, [
    { key: 'country', title: 'Country' },
    { key: 'conversations', title: 'Conversations' },
    { key: 'buyers', title: 'Unique buyers' },
  ]))
  lines.push('')
  lines.push('## Country Distribution - Conversations With Messages')
  lines.push('')
  lines.push(markdownTable(facts.country_distribution_with_messages, [
    { key: 'country', title: 'Country' },
    { key: 'conversations', title: 'Conversations' },
    { key: 'buyers', title: 'Unique buyers' },
  ]))
  lines.push('')
  lines.push('## Message Signals')
  lines.push('')
  lines.push(`- Buyer asked for photo/video: ${messageSignals.buyer_asked_photo_video_conversations}/${totals.total_conversations_with_messages} (${messageSignals.buyer_asked_photo_video_pct_of_message_conversations}%)`)
  lines.push(`- Seller mentioned manager: ${messageSignals.seller_mentioned_manager_conversations}/${totals.total_conversations_with_messages} (${messageSignals.seller_mentioned_manager_pct_of_message_conversations}%)`)
  lines.push(`- Both photo/video request and manager handoff: ${messageSignals.both_photo_video_and_manager_conversations}/${totals.total_conversations_with_messages} (${messageSignals.both_photo_video_and_manager_pct_of_message_conversations}%)`)
  lines.push('')
  lines.push('## Product Signals - Explicit Product Cards')
  lines.push('')
  if (facts.product_signals.length) {
    lines.push(markdownTable(facts.product_signals, [
      { key: 'product_name', title: 'Product' },
      { key: 'conversation_mentions', title: 'Conversations' },
      { key: 'buyer_message_mentions', title: 'Buyer mentions' },
      { key: 'countries', title: 'Countries' },
      { key: 'unique_buyers', title: 'Unique buyers' },
    ]))
  } else {
    lines.push('No explicit product card signals found.')
  }
  lines.push('')
  lines.push('## Buyer Priority Signals - Keyword Based')
  lines.push('')
  lines.push('Priority combines buyer intent, merchant-unread urgency, and buyer engagement. Merchant unread never raises the buyer-intent level.')
  lines.push('')
  if (facts.buyer_priority_signals.length) {
    lines.push(markdownTable(facts.buyer_priority_signals, [
      { key: 'contactName', title: 'Contact' },
      { key: 'country', title: 'Country' },
      { key: 'priority', title: 'Priority' },
      { key: 'intent', title: 'Buyer intent' },
      { key: 'priorityScore', title: 'Priority score' },
      { key: 'merchantUnreadMessageCount', title: 'Merchant unread' },
      { key: 'signals', title: 'Signals' },
      { key: 'evidenceBuyerMessage', title: 'Evidence buyer message' },
      { key: 'recommendedAction', title: 'Recommended action' },
    ]))
  } else {
    lines.push('No buyer priority signals found.')
  }
  lines.push('')
  lines.push('## Top Contacts With Merchant-Unread Messages')
  lines.push('')
  lines.push(markdownTable(facts.top_unread_contacts, [
    { key: 'contactName', title: 'Contact' },
    { key: 'country', title: 'Country' },
    { key: 'contactLevel', title: 'Level' },
    { key: 'merchantUnreadMessageCount', title: 'Merchant unread' },
  ]))
  lines.push('')
  lines.push('## Source Checksums')
  lines.push('')
  lines.push(`- Conversations: ${facts.sources.conversation_sha256}`)
  lines.push(`- Messages: ${facts.sources.message_sha256}`)
  lines.push('')
  return `${lines.join('\n')}\n`
}

function writeFacts({
  outputDir,
  readyManifestFile = '',
  readyToken = '',
}) {
  if (!readyManifestFile || !readyToken) {
    throw new Error('Ready manifest input mode requires readyManifestFile and readyToken')
  }
  if (!outputDir) throw new Error('outputDir is required')
  const ready = loadReadyDataset({ readyManifestFile, readyToken })
  const facts = buildFactsFromReady(ready)
  const targetDir = path.resolve(outputDir)
  fs.mkdirSync(targetDir, { recursive: true })
  const jsonPath = path.join(targetDir, 'analysis_facts.json')
  const markdownPath = path.join(targetDir, 'analysis_facts.md')
  fs.writeFileSync(jsonPath, `${JSON.stringify(facts, null, 2)}\n`, 'utf8')
  fs.writeFileSync(markdownPath, renderMarkdown(facts), 'utf8')
  return { facts, jsonPath, markdownPath }
}

function buildFactsFromReady(ready) {
  return buildFacts({
    conversationFile: ready.conversationFile,
    messageFile: ready.messageFile,
    readyManifestFile: ready.readyManifestFile,
    readyManifestRef: ready.descriptor.readyManifestRef,
    readyToken: ready.descriptor.readyToken,
    conversationSourceRef: ready.conversationRef,
    messageSourceRef: ready.messageRef,
    readyProvenance: ready.descriptor,
    verifiedConversationPayload: ready.conversationPayload,
    verifiedMessagePayload: ready.messagePayload,
    verifiedConversationSha256: ready.conversationSha256,
    verifiedMessageSha256: ready.messageSha256,
  })
}

const CLI_ARGUMENTS = new Map([
  ['--ready-manifest-file', 'readyManifestFile'],
  ['--ready-token', 'readyToken'],
  ['--output-dir', 'outputDir'],
  ['--format', 'format'],
])

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index]
    const key = CLI_ARGUMENTS.get(item)
    if (!key) {
      throw new Error(`Unsupported argument: ${item}`)
    }
    if (Object.hasOwn(args, key)) {
      throw new Error(`Duplicate argument: ${item}`)
    }
    const value = argv[index + 1]
    if (typeof value !== 'string' || !value.trim() || value.startsWith('--')) {
      throw new Error(`${item} requires a value`)
    }
    args[key] = value
    index += 1
  }
  if (!args.readyManifestFile || !args.readyToken) {
    throw new Error(
      'Ready manifest input mode requires both --ready-manifest-file and --ready-token',
    )
  }
  if (!args.outputDir) throw new Error('Missing required argument: --output-dir')
  if (args.format && args.format !== 'json') {
    throw new Error('--format only supports json')
  }
  return args
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const result = writeFacts({
    outputDir: args.outputDir,
    readyManifestFile: args.readyManifestFile,
    readyToken: args.readyToken,
  })
  process.stdout.write(`${JSON.stringify({
    success: true,
    facts_file: result.jsonPath,
    markdown_file: result.markdownPath,
    totals: result.facts.totals,
  })}\n`)
}

if (require.main === module) {
  try {
    main()
  } catch (error) {
    process.stderr.write(`${error && error.stack ? error.stack : String(error)}\n`)
    process.exit(1)
  }
}

module.exports = {
  buildFacts,
  loadReadyDataset,
  renderMarkdown,
  writeFacts,
}
