'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const test = require('node:test')

const {
  buildFacts,
  renderMarkdown,
  writeFacts,
} = require('./store-analysis-facts')
const SCRIPT_PATH = path.join(__dirname, 'store-analysis-facts.js')

function writeJson(dir, name, value) {
  const filePath = path.join(dir, name)
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  return filePath
}

function checksum(value) {
  return `sha256:${crypto.createHash('sha256').update(value).digest('hex')}`
}

function runFactsCLI(args) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    encoding: 'utf8',
  })
}

function buildSyntheticFacts(t, { conversations, messageConversations }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-facts-signals-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const conversationFile = writeJson(dir, 'conversations.json', { conversations })
  const messageFile = writeJson(dir, 'messages.json', {
    conversations: messageConversations,
  })
  return buildFacts({ conversationFile, messageFile })
}

function createReadyFixture(dir, overrides = {}) {
  const deliveryRoot = path.join(dir, 'delivery')
  const storeRoot = path.join(dir, 'store')
  const analysisRequestId = 'ready-test-1'
  const readyDir = path.join(storeRoot, 'ready', analysisRequestId)
  fs.mkdirSync(readyDir, { recursive: true })

  const conversations = overrides.conversations || {
    schemaVersion: 'chat_analysis_conversations_ready_v1',
    analysisRequestId,
    status: 'ready',
    meta: {
      scope: { domain: 'icbu', accountIds: ['9000000000001'] },
      timeRange: {
        startDate: '2026-07-20',
        endDate: '2026-07-22',
        timezone: 'Asia/Shanghai',
      },
      totalConversations: 3,
      totalFailedWorkItems: 0,
    },
    conversations: [
      {
        chatLink: 'https://example.invalid/chat/c1',
        contactAliId: '90071992547409931234',
        contactEmail: 'casey-one@example.invalid',
        contactLevel: 'L3',
        contactLoginId: 'casey-one',
        contactName: 'Casey Example',
        conversationCreateTime: '2026-07-20 09:00:00',
        conversationId: 'c1',
        conversationModifyTime: '2026-07-21 10:00:00',
        country: 'US',
        hasUnread: true,
        lastActiveTime: '2026-07-21 10:00:00',
        latestMessage: {
          sendTime: '2026-07-21 10:00:00',
          timestamp: 1784599200000,
        },
        latestMessageTimestamp: 1784599200000,
        sellerAliId: '90071992547409939999',
        stage: 'inquiry',
        tags: ['priority'],
        unreadMessageCount: 2,
      },
      {
        chatLink: 'https://example.invalid/chat/c2',
        contactAliId: '90071992547409939876',
        contactEmail: '',
        contactLevel: '',
        contactLoginId: 'casey-two',
        contactName: 'Casey Example',
        conversationCreateTime: '2026-07-20 11:00:00',
        conversationId: 'c2',
        conversationModifyTime: '2026-07-21 11:00:00',
        country: 'US',
        hasUnread: false,
        lastActiveTime: '2026-07-21 11:00:00',
        latestMessage: {
          sendTime: '2026-07-21 11:00:00',
          timestamp: 1784602800000,
        },
        latestMessageTimestamp: null,
        sellerAliId: '90071992547409939999',
        stage: '',
        tags: [],
        unreadMessageCount: 0,
      },
      {
        chatLink: 'https://example.invalid/chat/c3',
        contactAliId: '90071992547409931234',
        contactEmail: 'casey-one@example.invalid',
        contactLevel: 'L3',
        contactLoginId: 'casey-one',
        contactName: 'Casey Example',
        conversationCreateTime: '2026-07-21 12:00:00',
        conversationId: 'c3',
        conversationModifyTime: '2026-07-22 12:00:00',
        country: 'US',
        hasUnread: false,
        lastActiveTime: '2026-07-22 12:00:00',
        latestMessage: {
          sendTime: '2026-07-22 12:00:00',
          timestamp: 1784692800000,
        },
        latestMessageTimestamp: 1784692800000,
        sellerAliId: '90071992547409939999',
        stage: 'follow-up',
        tags: [],
        unreadMessageCount: 0,
      },
    ],
    failures: [],
    warnings: [],
  }
  const messages = overrides.messages || {
    schemaVersion: 'chat_analysis_messages_ready_v1',
    analysisRequestId,
    status: 'ready',
    meta: {
      scope: { domain: 'icbu', accountIds: ['9000000000001'] },
      timeRange: {
        startDate: '2026-07-20',
        endDate: '2026-07-22',
        timezone: 'Asia/Shanghai',
      },
      totalConversations: 1,
      totalFailedWorkItems: 0,
      totalMessages: 2,
    },
    conversations: [
      {
        conversationId: 'c1',
        messages: [
          {
            content: 'price please',
            from: 'buyer',
            isRead: false,
            quoteMessage: null,
            senderRole: 'buyer',
            text: 'legacy sample request must not win',
            time: '2026-07-21 10:00:00',
          },
          {
            content: 'price please',
            from: 'buyer',
            isRead: false,
            quoteMessage: null,
            senderRole: 'buyer',
            text: 'legacy sample request must not win',
            time: '2026-07-21 10:00:00',
          },
        ],
      },
    ],
    failures: [],
    warnings: [],
  }
  const conversationBytes = Buffer.from(`${JSON.stringify(conversations, null, 2)}\n`)
  const messageBytes = Buffer.from(`${JSON.stringify(messages, null, 2)}\n`)
  fs.writeFileSync(path.join(readyDir, 'conversations_ready.json'), conversationBytes)
  fs.writeFileSync(path.join(readyDir, 'messages_ready.json'), messageBytes)
  const provenance = overrides.provenance === null
    ? null
    : (overrides.provenance || {
        schemaVersion: 'chat_analysis_provenance_ready_v1',
        analysisRequestId,
        terminalStatus: 'ready',
        partial: false,
        warnings: [],
        failures: [],
        request: {
          analysisRequestId,
          scope: { domain: 'icbu', accountIds: ['9000000000001'] },
          timeRange: {
            startDate: '2026-07-20',
            endDate: '2026-07-22',
            timezone: 'Asia/Shanghai',
          },
          include: { conversations: true, messages: true },
          policyProfile: 'messageShardInteractive',
        },
      })
  const provenanceBytes = provenance
    ? Buffer.from(`${JSON.stringify(provenance, null, 2)}\n`)
    : null
  if (provenanceBytes) {
    fs.writeFileSync(path.join(readyDir, 'provenance_ready.json'), provenanceBytes)
  }

  const manifest = {
    schemaVersion: 1,
    analysisRequestId,
    stagePlanChecksum: `sha256:${'1'.repeat(64)}`,
    objectChecksums: { 'synthetic/object': `sha256:${'2'.repeat(64)}` },
    artifacts: {
      'conversations_ready.json': checksum(conversationBytes),
      'messages_ready.json': checksum(messageBytes),
      ...(provenanceBytes
        ? { 'provenance_ready.json': checksum(provenanceBytes) }
        : {}),
    },
  }
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest)}\n`)
  fs.writeFileSync(path.join(readyDir, 'dataset_manifest.json'), manifestBytes)

  return {
    analysisRequestId,
    deliveryRoot,
    manifest,
    provenance,
    provenanceFile: path.join(readyDir, 'provenance_ready.json'),
    readyManifestFile: path.join(readyDir, 'dataset_manifest.json'),
    readyToken: checksum(manifestBytes),
    readyDir,
    storeRoot,
  }
}

function resignReadyFixture(fixture) {
  const conversationBytes = fs.readFileSync(path.join(fixture.readyDir, 'conversations_ready.json'))
  const messageBytes = fs.readFileSync(path.join(fixture.readyDir, 'messages_ready.json'))
  const provenanceBytes = fs.existsSync(fixture.provenanceFile)
    ? fs.readFileSync(fixture.provenanceFile)
    : null
  const manifest = {
    ...fixture.manifest,
    artifacts: {
      'conversations_ready.json': checksum(conversationBytes),
      'messages_ready.json': checksum(messageBytes),
      ...(provenanceBytes
        ? { 'provenance_ready.json': checksum(provenanceBytes) }
        : {}),
    },
  }
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest)}\n`)
  fs.writeFileSync(path.join(fixture.readyDir, 'dataset_manifest.json'), manifestBytes)
  fixture.manifest = manifest
  fixture.readyToken = checksum(manifestBytes)
}

function setReadyAccountIds(fixture, accountIds) {
  for (const basename of ['conversations_ready.json', 'messages_ready.json']) {
    const filePath = path.join(fixture.readyDir, basename)
    const payload = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    payload.meta.scope.accountIds = accountIds.slice()
    fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`)
  }
  const provenance = JSON.parse(fs.readFileSync(fixture.provenanceFile, 'utf8'))
  provenance.request.scope.accountIds = accountIds.slice()
  fs.writeFileSync(fixture.provenanceFile, `${JSON.stringify(provenance, null, 2)}\n`)
  resignReadyFixture(fixture)
}

test('builds deterministic store analysis facts from conversation and message files', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-facts-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const conversationFile = writeJson(dir, 'conversations_self.json', {
    meta: {
      accounts: ['seller-1'],
      endDate: '2026-07-22',
      failureRatio: 0,
      scope: 'self',
      startDate: '2026-07-08',
      succeededAccounts: ['seller-1'],
      totalAccounts: 1,
      totalConversations: 4,
      totalFailedAccounts: 0,
    },
    conversations: [
      { conversationId: 'c1', contactAliId: 'b1', contactName: 'Alice', country: 'US', contactLevel: 'L1+', unreadMessageCount: 3, hasUnread: true },
      { conversationId: 'c2', contactAliId: 'b2', contactName: 'Bob', country: 'US', unreadMessageCount: 0, hasUnread: false },
      { conversationId: 'c3', contactAliId: 'b3', contactName: 'Cara', country: 'CA', unreadMessageCount: 5, hasUnread: true },
      { conversationId: 'c4', contactAliId: 'b4', contactName: 'Drew', country: 'MX', unreadMessageCount: 1, hasUnread: true },
    ],
  })
  const messageFile = writeJson(dir, 'messages_self.json', {
    meta: {
      scope: 'self',
      startDate: '2026-07-08',
      endDate: '2026-07-22',
      sourceConversationFile: conversationFile,
      totalInputConversations: 4,
      totalConversationsWithMessages: 3,
      totalMessages: 6,
      totalParts: 1,
    },
    conversations: [
      {
        conversationId: 'c1',
        messages: [
          { from: 'buyer', text: 'This is a product card. The product is Alpha Cotton Tee, priced at $4.30, with a minimum order of 1.0 Piece', time: '2026-07-20 09:59:00' },
          { from: 'buyer', text: 'Can I see photos and video?', time: '2026-07-20 10:00:00' },
          { from: 'seller', text: 'I will ask my manager.', time: '2026-07-20 10:01:00' },
        ],
      },
      {
        conversationId: 'c2',
        messages: [
          { from: 'buyer', text: 'This is a product card. The product is Beta Zip Hoodie, priced at $6.80, with a minimum order of 2.0 Pieces', time: '2026-07-20 10:59:00' },
          { from: 'buyer', text: 'price please for 10 pieces and shipping to US. Can I use PayPal?', time: '2026-07-20 11:00:00' },
          { from: 'seller', text: 'Sure', time: '2026-07-20 11:01:00' },
        ],
      },
      {
        conversationId: 'c3',
        messages: [
          { from: 'buyer', text: 'real time picture?', time: '2026-07-20 12:00:00' },
          { from: 'seller', text: 'Checking.', time: '2026-07-20 12:01:00' },
        ],
      },
    ],
  })

  const facts = buildFacts({ conversationFile, messageFile })

  assert.equal(facts.totals.total_conversations, 4)
  assert.equal(facts.totals.total_conversations_with_messages, 3)
  assert.equal(facts.totals.total_messages, 8)
  assert.equal(facts.coverage.status, 'partial')
  assert.deepEqual(facts.coverage.metadata_mismatches, [
    { field: 'message.meta.totalMessages', declared: 6, actual: 8 },
  ])
  assert.deepEqual(facts.country_distribution_all_conversations.slice(0, 3), [
    { country: 'US', conversations: 2, buyers: 2 },
    { country: 'CA', conversations: 1, buyers: 1 },
    { country: 'MX', conversations: 1, buyers: 1 },
  ])
  assert.deepEqual(facts.country_distribution_with_messages, [
    { country: 'US', conversations: 2, buyers: 2 },
    { country: 'CA', conversations: 1, buyers: 1 },
  ])
  assert.equal(facts.message_signals.buyer_asked_photo_video_conversations, 2)
  assert.equal(facts.message_signals.seller_mentioned_manager_conversations, 1)
  assert.equal(facts.message_signals.both_photo_video_and_manager_conversations, 1)
  assert.deepEqual(facts.product_signals.map((product) => product.product_name), [
    'Alpha Cotton Tee',
    'Beta Zip Hoodie',
  ])
  assert.equal(facts.product_signals[0].conversation_mentions, 1)
  assert.equal(facts.product_signals[0].buyer_message_mentions, 1)
  assert.equal(facts.buyer_priority_signals[0].contactName, 'Bob')
  assert.equal(facts.buyer_priority_signals[0].intent, 'high')
  assert.equal(facts.buyer_priority_signals[0].buyerIntentScore, 120)
  assert.equal(facts.buyer_priority_signals[0].followUpUrgencyScore, 0)
  assert.equal(facts.buyer_priority_signals[0].engagementScore, 0)
  assert.equal(facts.buyer_priority_signals[0].priorityScore, 120)
  assert.equal(
    facts.buyer_priority_signals[0].score,
    facts.buyer_priority_signals[0].priorityScore,
  )
  assert.deepEqual(facts.buyer_priority_signals[0].signals, [
    'price/quote',
    'quantity/order',
    'payment',
    'shipping',
  ])
  assert.equal(facts.buyer_priority_signals[0].evidenceBuyerMessage, 'price please for 10 pieces and shipping to US. Can I use PayPal?')
  const buyersByName = new Map(facts.buyer_priority_signals.map((row) => [row.contactName, row]))
  const unreadByName = new Map(facts.top_unread_contacts.map((row) => [row.contactName, row]))
  assert.match(buyersByName.get('Alice').subjectKey, /^[a-f0-9]{24}$/)
  assert.equal(buyersByName.get('Alice').subjectKey, unreadByName.get('Alice').subjectKey)
  assert.equal(buyersByName.get('Cara').subjectKey, unreadByName.get('Cara').subjectKey)
  assert.notEqual(buyersByName.get('Alice').subjectKey, buyersByName.get('Cara').subjectKey)
})

test('keeps buyer intent independent from merchant unread, message read state, and engagement', (t) => {
  const conversations = [
    {
      conversationId: 'unread-zero-false',
      contactAliId: 'buyer-1',
      contactName: 'Unread Zero False',
      unreadMessageCount: 0,
      hasUnread: false,
    },
    {
      conversationId: 'unread-zero-true',
      contactAliId: 'buyer-2',
      contactName: 'Unread Zero True',
      unreadMessageCount: 0,
      hasUnread: false,
    },
    {
      conversationId: 'merchant-unread',
      contactAliId: 'buyer-3',
      contactName: 'Merchant Unread',
      unreadMessageCount: 10,
      hasUnread: true,
    },
    {
      conversationId: 'engaged',
      contactAliId: 'buyer-4',
      contactName: 'Engaged',
      unreadMessageCount: 0,
      hasUnread: false,
    },
  ]
  const intentMessage = 'Please quote the price and tell me whether I can pay by PayPal.'
  const message = (content, isRead) => ({
    content,
    from: 'buyer',
    senderRole: 'buyer',
    isRead,
    time: '2026-07-30 10:00:00',
  })
  const messageConversations = [
    {
      conversationId: 'unread-zero-false',
      messages: [message(intentMessage, false)],
    },
    {
      conversationId: 'unread-zero-true',
      messages: [message(intentMessage, true)],
    },
    {
      conversationId: 'merchant-unread',
      messages: [message(intentMessage, true)],
    },
    {
      conversationId: 'engaged',
      messages: [
        message(intentMessage, false),
        message('Thank you.', false),
        message('I am checking.', true),
        message('Please continue.', true),
        message('Okay.', false),
        message('That works for me.', true),
      ],
    },
  ]

  const facts = buildSyntheticFacts(t, { conversations, messageConversations })
  const byName = new Map(
    facts.buyer_priority_signals.map((row) => [row.contactName, row]),
  )
  const unreadFalse = byName.get('Unread Zero False')
  const unreadTrue = byName.get('Unread Zero True')
  const merchantUnread = byName.get('Merchant Unread')
  const engaged = byName.get('Engaged')

  assert.equal(unreadFalse.buyerIntentScore, 70)
  assert.equal(unreadTrue.buyerIntentScore, unreadFalse.buyerIntentScore)
  assert.equal(merchantUnread.buyerIntentScore, unreadFalse.buyerIntentScore)
  assert.equal(engaged.buyerIntentScore, unreadFalse.buyerIntentScore)
  assert.equal(unreadTrue.intent, unreadFalse.intent)
  assert.equal(merchantUnread.intent, unreadFalse.intent)
  assert.equal(engaged.intent, unreadFalse.intent)

  assert.equal(unreadFalse.followUpUrgencyScore, 0)
  assert.equal(unreadTrue.followUpUrgencyScore, 0)
  assert.equal(merchantUnread.followUpUrgencyScore, 20)
  assert.equal(engaged.followUpUrgencyScore, 0)
  assert.equal(unreadFalse.engagementScore, 0)
  assert.equal(unreadTrue.engagementScore, 0)
  assert.equal(merchantUnread.engagementScore, 0)
  assert.equal(engaged.engagementScore, 15)

  for (const row of [unreadFalse, unreadTrue, merchantUnread, engaged]) {
    assert.equal(
      row.priorityScore,
      row.buyerIntentScore + row.followUpUrgencyScore + row.engagementScore,
    )
    assert.equal(row.score, row.priorityScore)
  }
  assert.deepEqual(facts.top_unread_contacts.map((row) => ({
    contactName: row.contactName,
    unreadMessageCount: row.unreadMessageCount,
  })), [
    { contactName: 'Merchant Unread', unreadMessageCount: 10 },
  ])

  const markdown = renderMarkdown(facts)
  assert.match(markdown, /Merchant unread/)
  assert.doesNotMatch(markdown, /\|\s*Unread\s*\|/)
})

test('parses flexible inquiry and product card formats without treating wrappers as buyer intent', (t) => {
  const conversations = [
    {
      conversationId: 'inquiry-card',
      contactAliId: 'buyer-1',
      contactName: 'Inquiry Buyer',
      unreadMessageCount: 0,
      hasUnread: false,
    },
    {
      conversationId: 'single-product-card',
      contactAliId: 'buyer-2',
      contactName: 'Single Product Buyer',
      unreadMessageCount: 0,
      hasUnread: false,
    },
    {
      conversationId: 'legacy-product-card',
      contactAliId: 'buyer-3',
      contactName: 'Legacy Product Buyer',
      unreadMessageCount: 0,
      hasUnread: false,
    },
    {
      conversationId: 'product-id-only',
      contactAliId: 'buyer-4',
      contactName: 'Product ID Only Buyer',
      unreadMessageCount: 1,
      hasUnread: true,
    },
  ]
  const buyerMessage = (content) => ({
    content,
    from: 'buyer',
    senderRole: 'buyer',
    isRead: false,
    time: '2026-07-30 11:00:00',
  })
  const messageConversations = [
    {
      conversationId: 'inquiry-card',
      messages: [
        buyerMessage(
          'This is a inquiry card. Inquiry id is IQ-0; Product id is 1000. '
          + 'Product Name is Real Format Widget; '
          + "The note of the buyer's inquiry is Need 3 bags;",
        ),
        buyerMessage(
          'Inquiry Card: Product Name is Separator Widget, '
          + 'BuyerInquiryNote = Need a quote; Product ID=1002',
        ),
        buyerMessage(
          "THIS IS AN INQUIRY-CARD : Inquiry-ID = IQ-1; Product-ID: 1001; "
          + "Product-Name = Alpha Widget; The note of the buyer's inquiry: "
          + 'How much is the price and can I pay by PayPal?;',
        ),
      ],
    },
    {
      conversationId: 'single-product-card',
      messages: [
        buyerMessage(
          'This is a single-product card - Product id is 2002, '
          + 'Product name: Trade Assurance Address Hoodie.',
        ),
        buyerMessage(
          'THIS   IS A SINGLE PRODUCT   CARD : '
          + 'PRODUCT NAME IS Trade Assurance Address Hoodie',
        ),
      ],
    },
    {
      conversationId: 'legacy-product-card',
      messages: [buyerMessage(
        'this is a product-card: the product = Gamma Coat, '
        + 'priced at $3, with a minimum order of 10 Pieces',
      )],
    },
    {
      conversationId: 'product-id-only',
      messages: [buyerMessage(
        'THIS IS A SINGLE PRODUCT CARD : PRODUCT-ID=3003',
      )],
    },
  ]

  const facts = buildSyntheticFacts(t, { conversations, messageConversations })
  assert.deepEqual(
    facts.product_signals.map((row) => row.product_name).sort(),
    [
      'Alpha Widget',
      'Gamma Coat',
      'Real Format Widget',
      'Separator Widget',
      'Trade Assurance Address Hoodie',
    ],
  )

  const byName = new Map(
    facts.buyer_priority_signals.map((row) => [row.contactName, row]),
  )
  const inquiry = byName.get('Inquiry Buyer')
  assert.deepEqual(inquiry.signals, [
    'price/quote',
    'quantity/order',
    'payment',
  ])
  assert.equal(inquiry.buyerIntentScore, 100)
  assert.match(
    inquiry.evidenceBuyerMessage,
    /^How much is the price and can I pay by PayPal\?/,
  )
  assert.doesNotMatch(
    inquiry.evidenceBuyerMessage,
    /Inquiry-ID|Product-ID|Product-Name/i,
  )

  assert.equal(byName.has('Single Product Buyer'), false)
  assert.equal(byName.has('Legacy Product Buyer'), false)

  const idOnly = byName.get('Product ID Only Buyer')
  assert.equal(idOnly.buyerIntentScore, 0)
  assert.deepEqual(idOnly.signals, [])
  assert.equal(idOnly.products.length, 0)
})

test('does not derive buyer intent or evidence from generic card events', (t) => {
  const conversations = [
    {
      conversationId: 'generic-cards',
      contactAliId: 'buyer-1',
      contactName: 'Generic Card Buyer',
      unreadMessageCount: 1,
      hasUnread: true,
    },
    {
      conversationId: 'seller-cards',
      contactAliId: 'buyer-2',
      contactName: 'Seller Card Buyer',
      unreadMessageCount: 1,
      hasUnread: true,
    },
    {
      conversationId: 'plain-buyer-text',
      contactAliId: 'buyer-3',
      contactName: 'Plain Text Buyer',
      unreadMessageCount: 0,
      hasUnread: false,
    },
    {
      conversationId: 'bags-buyer-text',
      contactAliId: 'buyer-4',
      contactName: 'Bags Buyer',
      unreadMessageCount: 0,
      hasUnread: false,
    },
    {
      conversationId: 'items-buyer-text',
      contactAliId: 'buyer-5',
      contactName: 'Items Buyer',
      unreadMessageCount: 0,
      hasUnread: false,
    },
    {
      conversationId: 'product-card-unread',
      contactAliId: 'buyer-6',
      contactName: 'Product Card Unread Buyer',
      unreadMessageCount: 1,
      hasUnread: true,
    },
  ]
  const card = (content, senderRole) => ({
    content,
    from: senderRole,
    senderRole,
    isRead: false,
    time: '2026-07-30 12:00:00',
  })
  const messageConversations = [
    {
      conversationId: 'generic-cards',
      messages: [
        card('[Card] Trade Assurance', 'buyer'),
        card('  [  CARD  ]   Address', 'buyer'),
        card('[Card] Catalog Message', 'buyer'),
        card('[Card] Quote', 'buyer'),
        card('[Card] Quotation', 'buyer'),
        card('[Card] Order Payment', 'buyer'),
      ],
    },
    {
      conversationId: 'seller-cards',
      messages: [
        card('[Card] Quote', 'seller'),
        card('[Card] Quotation', 'seller'),
        card('[Card] Order Payment', 'seller'),
        card('[Card] Trade Assurance', 'seller'),
        card(
          'Please check https://example.invalid/trade-list-buyer?id=1',
          'buyer',
        ),
      ],
    },
    {
      conversationId: 'plain-buyer-text',
      messages: [
        card('总价1000美元，我要买10个。', 'buyer'),
      ],
    },
    {
      conversationId: 'bags-buyer-text',
      messages: [
        card('Need 3 bags.', 'buyer'),
      ],
    },
    {
      conversationId: 'items-buyer-text',
      messages: [
        card('Please add 2 items.', 'buyer'),
      ],
    },
    {
      conversationId: 'product-card-unread',
      messages: [
        card(
          'This is a product card. The product is Context Only Widget, '
          + 'priced at $3, with a minimum order of 10 Pieces',
          'buyer',
        ),
      ],
    },
  ]

  const facts = buildSyntheticFacts(t, { conversations, messageConversations })
  const byName = new Map(
    facts.buyer_priority_signals.map((row) => [row.contactName, row]),
  )
  for (const contactName of ['Generic Card Buyer', 'Seller Card Buyer']) {
    const row = byName.get(contactName)
    assert.equal(row.buyerIntentScore, 0)
    assert.deepEqual(row.signals, [])
    assert.equal(row.intent, 'low')
    assert.equal(row.followUpUrgencyScore, 2)
    assert.doesNotMatch(row.evidenceBuyerMessage, /^\s*\[card\]/i)
    assert.equal(row.score, row.priorityScore)
  }

  const plainText = byName.get('Plain Text Buyer')
  assert.deepEqual(plainText.signals, ['price/quote', 'quantity/order'])
  assert.equal(plainText.buyerIntentScore, 60)
  assert.deepEqual(byName.get('Bags Buyer').signals, ['quantity/order'])
  assert.deepEqual(byName.get('Items Buyer').signals, ['quantity/order'])

  const productCardUnread = byName.get('Product Card Unread Buyer')
  assert.equal(productCardUnread.buyerIntentScore, 0)
  assert.equal(productCardUnread.intent, 'low')
  assert.equal(productCardUnread.priority, 'medium')
  assert.equal(productCardUnread.followUpUrgencyScore, 2)
  assert.deepEqual(productCardUnread.signals, [])
  assert.deepEqual(productCardUnread.intentSignals, [])
  assert.equal(productCardUnread.evidenceBuyerMessage, '')
  assert.deepEqual(productCardUnread.products, ['Context Only Widget'])
})

test('strips UTF-8 BOM before parsing JSON files', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-facts-bom-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const conversationFile = path.join(dir, 'conversations_self.json')
  const messageFile = path.join(dir, 'messages_self.json')
  fs.writeFileSync(conversationFile, `\uFEFF${JSON.stringify({
    conversations: [{ conversationId: 'c1', contactAliId: 'b1', country: 'US' }],
  })}\n`, 'utf8')
  fs.writeFileSync(messageFile, `\uFEFF${JSON.stringify({
    conversations: [{ conversationId: 'c1', messages: [{ from: 'buyer', text: 'hello' }] }],
  })}\n`, 'utf8')

  const facts = buildFacts({ conversationFile, messageFile })
  assert.equal(facts.totals.total_messages, 1)
  assert.equal(facts.coverage.status, 'complete')
})

test('JSON parse error includes the input file path', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-facts-bad-json-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const conversationFile = path.join(dir, 'conversations_self.json')
  const messageFile = path.join(dir, 'messages_self.json')
  fs.writeFileSync(conversationFile, '{"conversations":[}\n', 'utf8')
  fs.writeFileSync(messageFile, '{"conversations":[]}\n', 'utf8')

  assert.throws(
    () => buildFacts({ conversationFile, messageFile }),
    new RegExp(`Failed to parse JSON file ${conversationFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
  )
})

test('marks coverage partial when message conversation ids do not map to source conversations', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-facts-unmatched-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const conversationFile = writeJson(dir, 'conversations_self.json', {
    conversations: [{ conversationId: 'c1', contactAliId: 'b1', country: 'US' }],
  })
  const messageFile = writeJson(dir, 'messages_self.json', {
    conversations: [
      { conversationId: 'c1', messages: [{ from: 'buyer', text: 'hello' }] },
      { conversationId: 'missing-c2', messages: [{ from: 'buyer', text: 'Can I see video?' }] },
    ],
  })

  const facts = buildFacts({ conversationFile, messageFile })
  assert.equal(facts.coverage.status, 'partial')
  assert.equal(facts.coverage.unmatched_message_conversation_count, 1)
  assert.deepEqual(facts.coverage.unmatched_message_conversation_ids, ['missing-c2'])
  assert.match(facts.coverage.warnings.join('\n'), /1 conversation group\(s\) with no matching source conversation/)
  assert.doesNotMatch(facts.coverage.warnings.join('\n'), /missing-c2/)
  assert.equal(facts.totals.total_conversations_with_messages, 2)
  assert.equal(facts.totals.total_messages, 2)
})

test('keeps UUID, short numeric, and alphanumeric conversation IDs out of coverage warnings', (t) => {
  const internalConversationIds = [
    '550e8400-e29b-41d4-a716-446655440000',
    '42',
    'conv-A9z',
  ]
  const facts = buildSyntheticFacts(t, {
    conversations: [{ conversationId: 'known-c1', contactAliId: 'buyer-1', country: 'US' }],
    messageConversations: [
      { conversationId: 'known-c1', messages: [{ from: 'buyer', text: 'hello' }] },
      ...internalConversationIds.map((conversationId) => ({
        conversationId,
        messages: [{ from: 'buyer', text: 'unmatched message' }],
      })),
    ],
  })

  const warnings = facts.coverage.warnings.join('\n')
  assert.equal(facts.coverage.status, 'partial')
  assert.equal(facts.coverage.unmatched_message_conversation_count, 3)
  assert.deepEqual(facts.coverage.unmatched_message_conversation_ids, internalConversationIds)
  assert.match(warnings, /3 conversation group\(s\) with no matching source conversation/)
  for (const conversationId of internalConversationIds) {
    assert.doesNotMatch(warnings, new RegExp(conversationId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  }
})

test('does not guess buyer metadata for an ambiguous legacy duplicate ID', (t) => {
  const duplicateId = 'legacy-duplicate-with-partial-messages'
  const facts = buildSyntheticFacts(t, {
    conversations: [
      {
        conversationId: duplicateId,
        contactAliId: 'buyer-one',
        contactName: 'Buyer One',
        country: 'US',
        sellerAliId: 'seller-one',
      },
      {
        conversationId: duplicateId,
        contactAliId: 'buyer-two',
        contactName: 'Buyer Two',
        country: 'DE',
        sellerAliId: 'seller-two',
      },
    ],
    messageConversations: [{
      conversationId: duplicateId,
      messages: [{ from: 'buyer', text: 'Please quote the price' }],
    }],
  })

  assert.equal(facts.coverage.status, 'partial')
  assert.equal(facts.coverage.ambiguous_message_conversation_count, 1)
  assert.deepEqual(facts.coverage.ambiguous_message_conversation_ids, [duplicateId])
  assert.equal(facts.coverage.conversations_without_messages, 2)
  assert.equal(facts.totals.total_messages, 1)
  assert.equal(facts.buyer_priority_signals[0].contactName, 'UNKNOWN')
  assert.equal(facts.buyer_priority_signals[0].country, 'UNKNOWN')
  assert.match(facts.coverage.warnings.join('\n'), /cannot be matched to a seller account unambiguously/)
  assert.doesNotMatch(facts.coverage.warnings.join('\n'), new RegExp(duplicateId))
})

test('reads Ready v1 through a verified manifest without dropping conversations or duplicate messages', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-v1-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const outputDir = path.join(fixture.deliveryRoot, 'data', 'store-analysis')

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir,
  })

  assert.equal(result.facts.schema_version, 'chat-analysis-store-facts/v1')
  assert.equal(result.facts.analysis_request_id, fixture.analysisRequestId)
  assert.equal(result.facts.totals.total_conversations, 3)
  assert.equal(result.facts.totals.total_conversations_with_messages, 1)
  assert.equal(result.facts.totals.total_messages, 2)
  assert.equal(result.facts.coverage.conversations_without_messages, 2)
  assert.equal(result.facts.coverage.status, 'complete')
  assert.deepEqual(result.facts.country_distribution_all_conversations, [
    { country: 'US', conversations: 3, buyers: 2 },
  ])
  assert.deepEqual(result.facts.country_distribution_with_messages, [
    { country: 'US', conversations: 1, buyers: 1 },
  ])
  assert.equal(result.facts.date_range.start_date, '2026-07-20')
  assert.equal(result.facts.date_range.end_date, '2026-07-22')
  assert.equal(result.facts.date_range.timezone, 'Asia/Shanghai')
  assert.deepEqual(result.facts.scope, { domain: 'icbu', accountIds: ['9000000000001'] })
  assert.equal(result.facts.buyer_priority_signals[0].evidenceBuyerTime, '2026-07-21T10:00:00+08:00')
  assert.equal(result.facts.buyer_priority_signals[0].evidenceBuyerMessage, 'price please')
  assert.deepEqual(result.facts.buyer_priority_signals[0].signals, ['price/quote'])
  assert.equal(
    JSON.stringify(result.facts).includes('legacy sample request must not win'),
    false,
  )
  assert.equal(
    result.facts.sources.conversation_file,
    `ready/${fixture.analysisRequestId}/conversations_ready.json`,
  )
  assert.equal(
    result.facts.sources.message_file,
    `ready/${fixture.analysisRequestId}/messages_ready.json`,
  )
  const jsonPath = path.join(outputDir, 'analysis_facts.json')
  const markdownPath = path.join(outputDir, 'analysis_facts.md')
  assert.equal(fs.existsSync(jsonPath), true)
  assert.equal(fs.existsSync(markdownPath), true)
})

test('keeps account-local duplicate conversation IDs separate in Ready facts', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-duplicate-id-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const duplicateId = 'duplicate-across-sellers'
  const conversationFile = path.join(fixture.readyDir, 'conversations_ready.json')
  const messageFile = path.join(fixture.readyDir, 'messages_ready.json')
  const conversationPayload = JSON.parse(fs.readFileSync(conversationFile, 'utf8'))
  const messagePayload = JSON.parse(fs.readFileSync(messageFile, 'utf8'))

  conversationPayload.conversations = [
    {
      ...conversationPayload.conversations[0],
      conversationId: duplicateId,
      contactAliId: 'buyer-one',
      contactName: 'Buyer One',
      country: 'US',
      hasUnread: false,
      sellerAliId: 'seller-one',
      unreadMessageCount: 0,
    },
    {
      ...conversationPayload.conversations[1],
      conversationId: duplicateId,
      contactAliId: 'buyer-two',
      contactName: 'Buyer Two',
      country: 'DE',
      hasUnread: false,
      sellerAliId: 'seller-two',
      unreadMessageCount: 0,
    },
  ]
  conversationPayload.meta.totalConversations = 2
  messagePayload.conversations = [
    {
      conversationId: duplicateId,
      messages: [{
        content: 'Please quote the price',
        from: 'buyer',
        isRead: true,
        quoteMessage: null,
        senderRole: 'buyer',
        time: '2026-07-21 10:00:00',
      }],
    },
    {
      conversationId: duplicateId,
      messages: [{
        content: 'Please advise delivery method',
        from: 'buyer',
        isRead: true,
        quoteMessage: null,
        senderRole: 'buyer',
        time: '2026-07-21 11:00:00',
      }],
    },
  ]
  messagePayload.meta.totalConversations = 2
  messagePayload.meta.totalMessages = 2
  fs.writeFileSync(conversationFile, `${JSON.stringify(conversationPayload, null, 2)}\n`)
  fs.writeFileSync(messageFile, `${JSON.stringify(messagePayload, null, 2)}\n`)
  setReadyAccountIds(fixture, ['9000000000001', '9000000000002'])

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir: path.join(fixture.deliveryRoot, 'data', 'store-analysis'),
  })

  assert.equal(result.facts.totals.total_conversations, 2)
  assert.equal(result.facts.totals.total_conversations_with_messages, 2)
  assert.equal(result.facts.totals.total_messages, 2)
  assert.equal(result.facts.coverage.status, 'complete')
  assert.deepEqual(result.facts.country_distribution_with_messages, [
    { country: 'DE', conversations: 1, buyers: 1 },
    { country: 'US', conversations: 1, buyers: 1 },
  ])
  const priorityByBuyer = new Map(
    result.facts.buyer_priority_signals.map((row) => [row.contactName, row]),
  )
  assert.deepEqual(priorityByBuyer.get('Buyer One').signals, ['price/quote'])
  assert.equal(priorityByBuyer.get('Buyer One').evidenceBuyerMessage, 'Please quote the price')
  assert.deepEqual(priorityByBuyer.get('Buyer Two').signals, ['shipping'])
  assert.equal(priorityByBuyer.get('Buyer Two').evidenceBuyerMessage, 'Please advise delivery method')
})

test('reads legacy Ready v1 directly from its manifest without copying data into delivery', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-manifest-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir, { provenance: null })
  const outputDir = path.join(fixture.deliveryRoot, 'data', 'store-analysis')

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir,
  })

  assert.equal(result.facts.analysis_request_id, fixture.analysisRequestId)
  assert.equal(result.facts.totals.total_conversations, 3)
  assert.equal(result.facts.totals.total_messages, 2)
  assert.equal(result.facts.coverage.provenance_status, 'legacy_missing')
  assert.equal(result.facts.coverage.terminal_status, 'unknown')
  assert.equal(result.facts.coverage.partial, null)
  assert.equal(result.facts.coverage.status, 'partial')
  assert.match(result.facts.coverage.warnings.join('\n'), /completeness is unknown/)
  assert.equal(
    fs.existsSync(path.join(fixture.deliveryRoot, '.runtime', 'chat-analysis', 'datasets')),
    false,
    'manifest mode must not create a delivery-local Ready context or copy',
  )
  assert.equal(fs.existsSync(path.join(outputDir, 'analysis_facts.json')), true)
})

test('CLI accepts the direct Ready manifest and token pair with JSON output format', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-manifest-cli-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const outputDir = path.join(fixture.deliveryRoot, 'data', 'store-analysis')

  const result = runFactsCLI([
    '--ready-manifest-file',
    fixture.readyManifestFile,
    '--ready-token',
    fixture.readyToken,
    '--output-dir',
    outputDir,
    '--format',
    'json',
  ])

  assert.equal(result.status, 0, result.stderr)
  const receipt = JSON.parse(result.stdout)
  assert.equal(receipt.success, true)
  assert.equal(receipt.totals.total_conversations, 3)
  assert.equal(receipt.totals.total_messages, 2)
})

test('CLI writes facts through a verified Ready manifest', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-cli-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const outputDir = path.join(fixture.deliveryRoot, 'data', 'cli-store-analysis')

  const result = runFactsCLI([
    '--ready-manifest-file',
    fixture.readyManifestFile,
    '--ready-token',
    fixture.readyToken,
    '--output-dir',
    outputDir,
  ])

  assert.equal(result.status, 0, result.stderr)
  const receipt = JSON.parse(result.stdout)
  assert.equal(receipt.success, true)
  assert.equal(receipt.totals.total_conversations, 3)
  assert.equal(receipt.totals.total_messages, 2)
  assert.equal(fs.existsSync(path.join(outputDir, 'analysis_facts.json')), true)
  assert.equal(fs.existsSync(path.join(outputDir, 'analysis_facts.md')), true)
})

for (const { name, args, error } of [
  {
    name: 'all required arguments missing',
    args: [],
    error: /requires both --ready-manifest-file and --ready-token/,
  },
  {
    name: 'output directory missing',
    args: [
      '--ready-manifest-file',
      '/tmp/dataset_manifest.json',
      '--ready-token',
      `sha256:${'1'.repeat(64)}`,
    ],
    error: /Missing required argument: --output-dir/,
  },
  {
    name: 'legacy raw artifact input',
    args: [
      '--conversation-file',
      '/tmp/conversations.json',
      '--output-dir',
      '/tmp/output',
    ],
    error: /Unsupported argument: --conversation-file/,
  },
  {
    name: 'unsupported output format',
    args: [
      '--ready-manifest-file',
      '/tmp/dataset_manifest.json',
      '--ready-token',
      `sha256:${'1'.repeat(64)}`,
      '--output-dir',
      '/tmp/output',
      '--format',
      'markdown',
    ],
    error: /--format only supports json/,
  },
  {
    name: 'unknown extra argument',
    args: [
      '--ready-manifest-file',
      '/tmp/dataset_manifest.json',
      '--ready-token',
      `sha256:${'1'.repeat(64)}`,
      '--output-dir',
      '/tmp/output',
      '--extra',
      'value',
    ],
    error: /Unsupported argument: --extra/,
  },
  {
    name: 'duplicate argument',
    args: [
      '--ready-manifest-file',
      '/tmp/dataset_manifest.json',
      '--ready-manifest-file',
      '/tmp/other/dataset_manifest.json',
      '--output-dir',
      '/tmp/output',
    ],
    error: /Duplicate argument: --ready-manifest-file/,
  },
]) {
  test(`CLI rejects ${name}`, () => {
    const result = runFactsCLI(args)
    assert.equal(result.status, 1)
    assert.match(result.stderr, error)
  })
}

test('CLI Ready mode does not add a delivery-root policy check', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-cli-output-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)

  const result = runFactsCLI([
    '--ready-manifest-file',
    fixture.readyManifestFile,
    '--ready-token',
    fixture.readyToken,
    '--output-dir',
    path.join(dir, 'outside-delivery'),
  ])

  assert.equal(result.status, 0, result.stderr)
  assert.equal(fs.existsSync(path.join(dir, 'outside-delivery', 'analysis_facts.json')), true)
})

test('accepts Ready provenance with exactly 200 accountIds', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-account-limit-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  setReadyAccountIds(
    fixture,
    Array.from({ length: 200 }, (_value, index) => String(index + 1)),
  )

  assert.doesNotThrow(() => writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir: path.join(fixture.deliveryRoot, 'data'),
  }))
})

for (const { name, accountIds, error } of [
  {
    name: 'empty accountIds',
    accountIds: [],
    error: /must contain 1\.\.200 account IDs/,
  },
  {
    name: 'null accountIds',
    accountIds: null,
    error: /must contain 1\.\.200 account IDs/,
  },
  {
    name: 'missing accountIds',
    accountIds: undefined,
    error: /request scope or identity is invalid/,
  },
  {
    name: 'numeric accountId value',
    accountIds: [9000000000001],
    error: /must be a 1\.\.20 digit JSON string/,
  },
  {
    name: 'comma-joined accountId',
    accountIds: ['9000000000001,9000000000002'],
    error: /must be a 1\.\.20 digit JSON string/,
  },
  {
    name: 'whitespace accountId',
    accountIds: [' 9000000000001 '],
    error: /must be a 1\.\.20 digit JSON string/,
  },
  {
    name: 'overlong accountId',
    accountIds: ['1'.repeat(21)],
    error: /must be a 1\.\.20 digit JSON string/,
  },
  {
    name: 'more than 200 accountIds',
    accountIds: Array.from({ length: 201 }, (_value, index) => String(index + 1)),
    error: /must contain 1\.\.200 account IDs/,
  },
  {
    name: 'duplicate accountIds',
    accountIds: ['9000000000001', '9000000000001'],
    error: /must not contain duplicate account IDs/,
  },
]) {
  test(`rejects Ready provenance request with ${name}`, (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-account-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const fixture = createReadyFixture(dir)
    const provenance = {
      ...fixture.provenance,
      request: {
        ...fixture.provenance.request,
        scope: {
          ...fixture.provenance.request.scope,
          accountIds,
        },
      },
    }
    fs.writeFileSync(fixture.provenanceFile, `${JSON.stringify(provenance, null, 2)}\n`)
    resignReadyFixture(fixture)

    assert.throws(
      () => writeFacts({
        readyManifestFile: fixture.readyManifestFile,
        readyToken: fixture.readyToken,
        outputDir: path.join(fixture.deliveryRoot, 'data'),
      }),
      error,
    )
  })
}

test('rejects a Ready artifact changed after the manifest was issued', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-tamper-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  fs.appendFileSync(path.join(fixture.readyDir, 'messages_ready.json'), ' ')

  assert.throws(
    () => writeFacts({
      readyManifestFile: fixture.readyManifestFile,
      readyToken: fixture.readyToken,
      outputDir: path.join(fixture.deliveryRoot, 'data'),
    }),
    /messages_ready\.json checksum mismatch/,
  )
})

test('preserves manifest-bound partial_ready provenance in Ready facts', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-partial-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const provenance = {
    ...fixture.provenance,
    terminalStatus: 'partial_ready',
    partial: true,
    warnings: ['one account was unavailable'],
  }
  fs.writeFileSync(fixture.provenanceFile, `${JSON.stringify(provenance, null, 2)}\n`)
  resignReadyFixture(fixture)

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir: path.join(fixture.deliveryRoot, 'data', 'store-analysis'),
  })

  assert.equal(result.facts.coverage.status, 'partial')
  assert.equal(result.facts.coverage.terminal_status, 'partial_ready')
  assert.equal(result.facts.coverage.partial, true)
  assert.equal(result.facts.coverage.blocking_warning_count, 1)
  assert.match(result.facts.coverage.warnings.join('\n'), /one account was unavailable/)
})

test('uses provenance failures as the only source failure count when artifact diagnostics disagree', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-failure-authority-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)

  const conversationPath = path.join(fixture.readyDir, 'conversations_ready.json')
  const conversations = JSON.parse(fs.readFileSync(conversationPath, 'utf8'))
  conversations.failures = [
    { code: 'artifact_conversation_failure_one' },
    { code: 'artifact_conversation_failure_two' },
  ]
  conversations.meta.totalFailedWorkItems = conversations.failures.length
  fs.writeFileSync(conversationPath, `${JSON.stringify(conversations, null, 2)}\n`)

  const messagePath = path.join(fixture.readyDir, 'messages_ready.json')
  const messages = JSON.parse(fs.readFileSync(messagePath, 'utf8'))
  messages.failures = [{ code: 'artifact_message_failure' }]
  messages.meta.totalFailedWorkItems = messages.failures.length
  fs.writeFileSync(messagePath, `${JSON.stringify(messages, null, 2)}\n`)

  const provenance = {
    ...fixture.provenance,
    terminalStatus: 'partial_ready',
    partial: true,
    failures: [{ code: 'official_provenance_failure' }],
    warnings: ['official provenance reports one failed work item'],
  }
  fs.writeFileSync(fixture.provenanceFile, `${JSON.stringify(provenance, null, 2)}\n`)
  resignReadyFixture(fixture)

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir: path.join(fixture.deliveryRoot, 'data', 'store-analysis'),
  })

  assert.equal(result.facts.coverage.source_failure_count, 1)
  assert.deepEqual(
    result.facts.coverage.warnings.filter((warning) => /failed work item\(s\)/.test(warning)),
    ['Ready data reports 1 failed work item(s)'],
  )
  assert.match(result.facts.coverage.warnings.join('\n'), /official provenance reports one failed work item/)
  assert.match(result.facts.coverage.warnings.join('\n'), /Ready failure reason: official_provenance_failure/)
  assert.doesNotMatch(result.facts.coverage.warnings.join('\n'), /Ready data reports 3 failed work item/)
})

test('accepts the complete warning list from legal large partial_ready provenance', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-large-partial-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const warnings = Array.from(
    { length: 2048 },
    (_value, index) =>
      `messageSnapshot message/icbu/9000000000001/202607${String((index % 31) + 1).padStart(2, '0')}-${index} failed after retry (partial_ready)`,
  )
  const provenance = {
    ...fixture.provenance,
    terminalStatus: 'partial_ready',
    partial: true,
    warnings,
  }
  fs.writeFileSync(fixture.provenanceFile, `${JSON.stringify(provenance, null, 2)}\n`)
  assert.ok(fs.statSync(fixture.provenanceFile).size > (64 << 10))
  resignReadyFixture(fixture)

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir: path.join(fixture.deliveryRoot, 'data', 'store-analysis'),
  })

  assert.equal(result.facts.coverage.blocking_warning_count, warnings.length)
  assert.equal(result.facts.coverage.warnings.at(-1), warnings.at(-1))
})

test('accepts the latest buyer fields without requiring unused conversation fields', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-minimal-buyer-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const conversationPath = path.join(fixture.readyDir, 'conversations_ready.json')
  const payload = JSON.parse(fs.readFileSync(conversationPath, 'utf8'))
  for (const conversation of payload.conversations) {
    for (const field of [
      'chatLink',
      'contactEmail',
      'contactLoginId',
      'conversationCreateTime',
      'conversationModifyTime',
      'hasUnread',
      'lastActiveTime',
      'latestMessage',
      'latestMessageTimestamp',
      'sellerAliId',
      'stage',
      'tags',
    ]) {
      delete conversation[field]
    }
  }
  fs.writeFileSync(conversationPath, `${JSON.stringify(payload, null, 2)}\n`)
  resignReadyFixture(fixture)

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir: path.join(fixture.deliveryRoot, 'data', 'store-analysis'),
  })

  assert.equal(result.facts.totals.total_conversations, 3)
  assert.equal(result.facts.country_distribution_all_conversations[0].buyers, 2)
})

test('writeFacts does not add an output-dir policy check in Ready mode', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-output-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir: path.join(dir, 'outside-delivery'),
  })
  assert.equal(result.jsonPath, path.join(dir, 'outside-delivery', 'analysis_facts.json'))
  assert.equal(fs.existsSync(result.jsonPath), true)
})

test('rejects a Ready token that does not match the exact manifest bytes', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-token-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)

  assert.throws(
    () => writeFacts({
      readyManifestFile: fixture.readyManifestFile,
      readyToken: `sha256:${'0'.repeat(64)}`,
      outputDir: path.join(fixture.deliveryRoot, 'data'),
    }),
    /readyToken does not match/,
  )
})

test('rejects Ready metadata counts that do not match actual arrays', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-counts-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const messagePath = path.join(fixture.readyDir, 'messages_ready.json')
  const messages = JSON.parse(fs.readFileSync(messagePath, 'utf8'))
  messages.meta.totalMessages = 999
  fs.writeFileSync(messagePath, `${JSON.stringify(messages, null, 2)}\n`)
  resignReadyFixture(fixture)

  assert.throws(
    () => writeFacts({
      readyManifestFile: fixture.readyManifestFile,
      readyToken: fixture.readyToken,
      outputDir: path.join(fixture.deliveryRoot, 'data'),
    }),
    /metadata counts do not match/,
  )
})

for (const { name, artifactName, mutate, error } of [
  {
    name: 'missing failures array',
    artifactName: 'conversations_ready.json',
    mutate: (payload) => {
      delete payload.failures
    },
    error: /conversations_ready\.json failures must be an array/,
  },
  {
    name: 'non-array warnings',
    artifactName: 'messages_ready.json',
    mutate: (payload) => {
      payload.warnings = {}
    },
    error: /messages_ready\.json warnings must be an array/,
  },
  {
    name: 'missing totalFailedWorkItems',
    artifactName: 'conversations_ready.json',
    mutate: (payload) => {
      delete payload.meta.totalFailedWorkItems
    },
    error: /meta\.totalFailedWorkItems must be a non-negative integer/,
  },
  {
    name: 'failed-work-item count mismatch',
    artifactName: 'messages_ready.json',
    mutate: (payload) => {
      payload.failures = [{ code: 'synthetic_failure' }]
    },
    error: /meta\.totalFailedWorkItems does not match failures length/,
  },
]) {
  test(`rejects Ready diagnostics with ${name}`, (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-diagnostics-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const fixture = createReadyFixture(dir)
    const artifactPath = path.join(fixture.readyDir, artifactName)
    const payload = JSON.parse(fs.readFileSync(artifactPath, 'utf8'))
    mutate(payload)
    fs.writeFileSync(artifactPath, `${JSON.stringify(payload, null, 2)}\n`)
    resignReadyFixture(fixture)

    assert.throws(
      () => writeFacts({
        readyManifestFile: fixture.readyManifestFile,
        readyToken: fixture.readyToken,
        outputDir: path.join(fixture.deliveryRoot, 'data'),
      }),
      error,
    )
  })
}

test('rejects Ready metadata whose request scope does not match provenance', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-scope-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const conversationPath = path.join(fixture.readyDir, 'conversations_ready.json')
  const conversations = JSON.parse(fs.readFileSync(conversationPath, 'utf8'))
  conversations.meta.scope.accountIds = ['another-account']
  fs.writeFileSync(conversationPath, `${JSON.stringify(conversations, null, 2)}\n`)
  resignReadyFixture(fixture)

  assert.throws(
    () => writeFacts({
      readyManifestFile: fixture.readyManifestFile,
      readyToken: fixture.readyToken,
      outputDir: path.join(fixture.deliveryRoot, 'data'),
    }),
    /meta scope\/timeRange does not match/,
  )
})

test('accepts legacy text only when the content key is absent', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-legacy-text-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const messagePath = path.join(fixture.readyDir, 'messages_ready.json')
  const messages = JSON.parse(fs.readFileSync(messagePath, 'utf8'))
  for (const message of messages.conversations[0].messages) {
    delete message.content
    message.text = 'legacy price request'
  }
  fs.writeFileSync(messagePath, `${JSON.stringify(messages, null, 2)}\n`)
  resignReadyFixture(fixture)

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir: path.join(fixture.deliveryRoot, 'data'),
  })

  assert.equal(result.facts.totals.total_messages, 2)
  assert.equal(result.facts.buyer_priority_signals[0].evidenceBuyerMessage, 'legacy price request')
})

test('uses senderRole when the latest Ready format reports from as unknown', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-sender-role-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const messagePath = path.join(fixture.readyDir, 'messages_ready.json')
  const messages = JSON.parse(fs.readFileSync(messagePath, 'utf8'))
  for (const message of messages.conversations[0].messages) {
    message.from = 'unknown'
    message.senderRole = 'buyer'
  }
  fs.writeFileSync(messagePath, `${JSON.stringify(messages, null, 2)}\n`)
  resignReadyFixture(fixture)

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir: path.join(fixture.deliveryRoot, 'data'),
  })

  assert.equal(result.facts.buyer_priority_signals.length, 1)
  assert.equal(result.facts.buyer_priority_signals[0].evidenceBuyerMessage, 'price please')
})

for (const { name, mutate, error } of [
  {
    name: 'neither content nor legacy text',
    mutate: (message) => {
      delete message.content
      delete message.text
    },
    error: /must contain string content or legacy text/,
  },
  {
    name: 'missing from',
    mutate: (message) => {
      delete message.from
    },
    error: /\.from must be a non-empty string/,
  },
  {
    name: 'missing senderRole',
    mutate: (message) => {
      delete message.senderRole
    },
    error: /\.senderRole must be a non-empty string/,
  },
  {
    name: 'missing time',
    mutate: (message) => {
      delete message.time
    },
    error: /\.time must be a non-empty string/,
  },
  {
    name: 'unsupported role',
    mutate: (message) => {
      message.from = 'system'
      message.senderRole = 'system'
    },
    error: /\.from must be buyer, seller, or unknown/,
  },
  {
    name: 'inconsistent from and senderRole',
    mutate: (message) => {
      message.senderRole = 'seller'
    },
    error: /from and senderRole must match/,
  },
]) {
  test(`rejects Ready messages with ${name}`, (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-message-shape-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const fixture = createReadyFixture(dir)
    const messagePath = path.join(fixture.readyDir, 'messages_ready.json')
    const messages = JSON.parse(fs.readFileSync(messagePath, 'utf8'))
    mutate(messages.conversations[0].messages[0])
    fs.writeFileSync(messagePath, `${JSON.stringify(messages, null, 2)}\n`)
    resignReadyFixture(fixture)

    assert.throws(
      () => writeFacts({
        readyManifestFile: fixture.readyManifestFile,
        readyToken: fixture.readyToken,
        outputDir: path.join(fixture.deliveryRoot, 'data'),
      }),
      error,
    )
  })
}

test('does not add a consumer hard gate for an empty Ready dataset', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-empty-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const conversationPath = path.join(fixture.readyDir, 'conversations_ready.json')
  const messagePath = path.join(fixture.readyDir, 'messages_ready.json')
  const conversations = JSON.parse(fs.readFileSync(conversationPath, 'utf8'))
  const messages = JSON.parse(fs.readFileSync(messagePath, 'utf8'))
  conversations.conversations = []
  conversations.meta.totalConversations = 0
  messages.conversations = []
  messages.meta.totalConversations = 0
  messages.meta.totalMessages = 0
  fs.writeFileSync(conversationPath, `${JSON.stringify(conversations, null, 2)}\n`)
  fs.writeFileSync(messagePath, `${JSON.stringify(messages, null, 2)}\n`)
  resignReadyFixture(fixture)

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir: path.join(fixture.deliveryRoot, 'data'),
  })
  assert.equal(result.facts.totals.total_conversations, 0)
  assert.equal(result.facts.totals.total_messages, 0)
  assert.equal(fs.existsSync(result.jsonPath), true)
})

test('does not add a consumer hard gate when Ready conversations have no messages', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-no-messages-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const messagePath = path.join(fixture.readyDir, 'messages_ready.json')
  const messages = JSON.parse(fs.readFileSync(messagePath, 'utf8'))
  messages.conversations = []
  messages.meta.totalConversations = 0
  messages.meta.totalMessages = 0
  fs.writeFileSync(messagePath, `${JSON.stringify(messages, null, 2)}\n`)
  resignReadyFixture(fixture)

  const result = writeFacts({
    readyManifestFile: fixture.readyManifestFile,
    readyToken: fixture.readyToken,
    outputDir: path.join(fixture.deliveryRoot, 'data'),
  })
  assert.equal(result.facts.totals.total_conversations, 3)
  assert.equal(result.facts.totals.total_messages, 0)
  assert.equal(result.facts.coverage.conversations_without_messages, 3)
})

test('rejects a Ready message group that is not paired to a source conversation', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-analysis-ready-unmatched-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fixture = createReadyFixture(dir)
  const messagePath = path.join(fixture.readyDir, 'messages_ready.json')
  const messages = JSON.parse(fs.readFileSync(messagePath, 'utf8'))
  messages.conversations[0].conversationId = 'missing-conversation'
  fs.writeFileSync(messagePath, `${JSON.stringify(messages, null, 2)}\n`)
  resignReadyFixture(fixture)

  assert.throws(
    () => writeFacts({
      readyManifestFile: fixture.readyManifestFile,
      readyToken: fixture.readyToken,
      outputDir: path.join(fixture.deliveryRoot, 'data'),
    }),
    /is absent from conversations_ready\.json/,
  )
})
