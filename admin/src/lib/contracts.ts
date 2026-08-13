import { z } from "zod";

/*
 * Frontend contracts for the Admin API (PLAN.md §4). These mirror the backend
 * `src/admin/contracts` zod definitions to avoid type drift. Strict types keep
 * form inputs and response normalization verifiable before submit/render.
 * Keep in sync when the backend contract evolves.
 */

/* ----------------------------- health / overview ----------------------------- */

export const healthStatusSchema = z.object({
  status: z.enum(["ok", "degraded", "down"]),
  fastify: z.enum(["ok", "down"]),
  redis: z.enum(["ok", "down"]),
  postgres: z.enum(["ok", "down"])
});

export const overviewSchema = z.object({
  health: healthStatusSchema.nullable(),
  metrics: z.object({
    conversations24h: z.number(),
    completedFlows24h: z.number(),
    failedFlows24h: z.number(),
    avgLatencyMs: z.number()
  }),
  recentEvents: z.array(z.object({
    id: z.string(),
    kind: z.string(),
    tenantId: z.string(),
    createdAt: z.string(),
    summary: z.string()
  }))
});

export type HealthStatus = z.infer<typeof healthStatusSchema>;
export type Overview = z.infer<typeof overviewSchema>;

/* ----------------------------------- auth ----------------------------------- */

export const adminAccountMeSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  displayName: z.string(),
  role: z.enum(["platform_admin", "tenant_admin"]),
  tenantId: z.string().nullable(),
  status: z.enum(["active", "disabled"])
});

export const loginInputSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1)
});

export const authMeSchema = z.object({
  account: adminAccountMeSchema,
  tenants: z.array(z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    status: z.enum(["active", "paused", "disabled"]),
    flowsBound: z.number(),
    createdAt: z.string()
  })),
  defaultTenantId: z.string().nullable()
});

export const okSchema = z.object({ ok: z.boolean() });

export const tenantApplicationSchema = z.object({
  id: z.string(),
  name: z.string(),
  keyPrefix: z.string(),
  active: z.boolean(),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string()
});

export const tenantApplicationCreateResultSchema = tenantApplicationSchema.extend({ key: z.string() });
export const tenantApplicationCreateInputSchema = z.object({ name: z.string().min(1).max(100) });
export type TenantApplication = z.infer<typeof tenantApplicationSchema>;
export type TenantApplicationCreateInput = z.infer<typeof tenantApplicationCreateInputSchema>;

export const adminAccountSchema = adminAccountMeSchema;

export const adminAccountCreateInputSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  role: z.enum(["platform_admin", "tenant_admin"]),
  tenantId: z.string().min(1).nullable().optional(),
  status: z.enum(["active", "disabled"]).default("active"),
  displayName: z.string().default("")
});

export const adminAccountUpdateInputSchema = z.object({
  role: z.enum(["platform_admin", "tenant_admin"]).optional(),
  tenantId: z.string().min(1).nullable().optional(),
  status: z.enum(["active", "disabled"]).optional(),
  displayName: z.string().optional()
});

export const adminAccountResetPasswordInputSchema = z.object({ password: z.string().min(8) });

export type AdminAccountMe = z.infer<typeof adminAccountMeSchema>;
export type AdminAccount = z.infer<typeof adminAccountSchema>;
export type AdminAccountCreateInput = z.infer<typeof adminAccountCreateInputSchema>;
export type AdminAccountUpdateInput = z.infer<typeof adminAccountUpdateInputSchema>;
export type LoginInput = z.infer<typeof loginInputSchema>;
export type AuthMe = z.infer<typeof authMeSchema>;

/* ---------------------------------- flows ----------------------------------- */

export const flowStateDefinitionSchema = z.object({
  slot: z.string().min(1).optional(),
  prompt: z.string().min(1).optional(),
  slotPolicy: z.object({
    required: z.boolean().optional(),
    sensitivity: z.enum(["low", "medium", "high"]).optional(),
    alternatives: z.array(z.string().min(1)).optional(),
    canSkip: z.boolean().optional(),
    reasonRequired: z.string().min(1).optional()
  }).strict().superRefine((policy, context) => {
    if (policy.required !== false && policy.canSkip === true) {
      context.addIssue({code: z.ZodIssueCode.custom, path: ["canSkip"], message: "必填 Slot 不允许 canSkip=true"});
    }
  }).optional(),
  next: z.string().min(1).optional(),
  transitions: z.record(z.string().min(1)).optional(),
  tool: z.object({ name: z.string().min(1), input: z.record(z.unknown()) }).optional(),
  policy: z.object({
    skillIds: z.array(z.string().min(1)).default([]),
    allowedTools: z.array(z.string().min(1)).optional(),
    action: z.string().min(1).optional(),
    style: z.string().min(1).optional(),
    constraints: z.array(z.string().min(1)).optional(),
    riskLevel: z.enum(["low", "medium", "high"]).optional(),
    commercialClaim: z.enum(["listed_price", "customer_quote", "discount_offer", "lowest_price", "stock_commitment", "delivery_commitment"]).optional(),
    subjectKeySlot: z.string().min(1).optional()
  }).strict().optional(),
  terminal: z.boolean().default(false)
});

export const flowDefinitionSchema = z.object({
  name: z.string().min(1),
  intent: z.string().min(1),
  initial_state: z.string().min(1),
  states: z.record(flowStateDefinitionSchema)
});

export const flowDefinitionSummarySchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  name: z.string(),
  currentPublishedVersion: z.number().nullable(),
  hasDraft: z.boolean(),
  draftVersion: z.number().nullable(),
  updatedAt: z.string()
});

export const flowVersionSchema = z.object({
  id: z.string(),
  flowDefinitionId: z.string(),
  version: z.number(),
  yaml: z.string(),
  status: z.enum(["draft", "published"]),
  checksum: z.string(),
  createdAt: z.string()
});

export const flowDetailSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  name: z.string(),
  currentPublishedVersion: z.number().nullable(),
  draft: flowVersionSchema.nullable(),
  published: flowVersionSchema.nullable(),
  history: z.array(flowVersionSchema)
});

export const flowCreateInputSchema = z.object({ name: z.string().min(1), yaml: z.string().min(1) });
export const flowSaveInputSchema = z.object({ yaml: z.string().min(1) });
export const flowValidateInputSchema = z.object({ yaml: z.string().min(1) });
export const flowRevertInputSchema = z.object({ version: z.number().int().positive() });
export const recommendedServiceDraftResultSchema = z.object({
  created: z.array(z.string()),
  skipped: z.array(z.string()),
  source: z.object({
    businessContextSummary: z.string(),
    categories: z.array(z.string()),
    serviceFields: z.array(z.enum([
      "service_need",
      "service_region",
      "service_address",
      "place_type",
      "area_size",
      "expected_visit_time",
      "contact_info"
    ]))
  }),
  warnings: z.array(z.string())
});

export const flowValidationResultSchema = z.object({
  ok: z.boolean(),
  errors: z.array(z.object({
    line: z.number().optional(),
    message: z.string(),
    path: z.string().optional()
  }))
});

export type FlowDefinition = z.infer<typeof flowDefinitionSchema>;
export type FlowDefinitionSummary = z.infer<typeof flowDefinitionSummarySchema>;
export type FlowVersion = z.infer<typeof flowVersionSchema>;
export type FlowDetail = z.infer<typeof flowDetailSchema>;
export type RecommendedServiceDraftResult = z.infer<typeof recommendedServiceDraftResultSchema>;
export type FlowValidationResult = z.infer<typeof flowValidationResultSchema>;

/* --------------------------------- intents ---------------------------------- */

export const intentRuleSchema = z.object({
  id: z.string(),
  intent: z.string().min(1),
  adapter: z.enum(["rule", "intento"]),
  examples: z.array(z.string()),
  replyHint: z.string().optional()
});

export const intentRoutingSchema = z.object({
  tenantId: z.string(),
  defaultAdapter: z.enum(["rule", "intento"]),
  intento: z.object({
    model: z.string(),
    baseURL: z.string().optional(),
    apiKey: z.string().optional(),
    hasApiKey: z.boolean().optional(),
    clearApiKey: z.boolean().optional(),
    projectDescription: z.string(),
    maxAttempts: z.number().optional()
  }),
  rules: z.array(intentRuleSchema)
});

export const intentRecognizeInputSchema = z.object({
  text: z.string().min(1)
});
export const intentRecognizeResultSchema = z.object({
  ok: z.boolean(),
  intent: z.string().optional(),
  confidence: z.number().optional(),
  data: z.record(z.unknown()).optional(),
  replyHint: z.string().optional(),
  source: z.enum(["llm", "rule", "fallback"]).optional(),
  candidates: z.array(z.object({
    intent: z.string(),
    confidence: z.number(),
    data: z.record(z.unknown()).optional(),
    replyHint: z.object({text: z.string(), slot: z.string()}).optional()
  })).optional(),
  error: z.string().optional(),
  latencyMs: z.number()
});

export type IntentRule = z.infer<typeof intentRuleSchema>;
export type IntentRouting = z.infer<typeof intentRoutingSchema>;
export type IntentRecognizeResult = z.infer<typeof intentRecognizeResultSchema>;

/* ---------------------------------- tools ----------------------------------- */

export const toolDefinitionSchema = z.object({
  id: z.string(),
  tenantId: z.string().nullable(),
  name: z.string().min(1),
  description: z.string(),
  builtIn: z.boolean(),
  scope: z.literal("tenant"),
  inputSchema: z.record(z.unknown()),
  createdAt: z.string()
});

export const toolCreateInputSchema = z.object({
  name: z.string().min(1),
  description: z.string().default(""),
  inputSchema: z.record(z.unknown())
});

export const toolTestInputSchema = z.object({ input: z.record(z.unknown()) });
export const toolTestResultSchema = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z.string().optional(),
  latencyMs: z.number(),
  dryRun: z.literal(true)
});

export type ToolDefinition = z.infer<typeof toolDefinitionSchema>;
export type ToolTestResult = z.infer<typeof toolTestResultSchema>;

/* -------------------------------- providers --------------------------------- */

export const platformLlmConnectionSchema = z.object({
  configured: z.boolean(),
  model: z.string().nullable(),
  baseURL: z.string(),
  hasApiKey: z.boolean(),
  capabilities: z.array(z.string())
});
export const platformLlmStatusSchema = z.object({
  intent: platformLlmConnectionSchema,
  customerChat: platformLlmConnectionSchema
});

export const knowledgeProviderConfigSchema = z.object({
  tenantId: z.string(),
  endpoint: z.string().min(1),
  apiKey: z.string().optional(),
  hasApiKey: z.boolean().optional(),
  clearApiKey: z.boolean().optional(),
  topK: z.number().int().positive(),
  timeoutMs: z.number().int().positive(),
  extra: z.record(z.unknown())
});

export const platformLlmTestInputSchema = z.object({target: z.enum(["intent", "customer_chat"])});
export const knowledgeTestInputSchema = z.object({ query: z.string().min(1) });

export const providerTestResultSchema = z.object({
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: z.string().optional(),
  latencyMs: z.number()
});

export type PlatformLlmStatus = z.infer<typeof platformLlmStatusSchema>;
export type KnowledgeProviderConfig = z.infer<typeof knowledgeProviderConfigSchema>;
export type ProviderTestResult = z.infer<typeof providerTestResultSchema>;

/* --------------------------------- tenants ---------------------------------- */

export const tenantSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  status: z.enum(["active", "paused", "disabled"]),
  flowsBound: z.number(),
  createdAt: z.string()
});

export const tenantDetailSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  status: z.enum(["active", "paused", "disabled"]),
  envJson: z.record(z.string()),
  flowOverrides: z.array(z.object({ flowName: z.string(), version: z.number() })),
  adapterBinding: z.enum(["rule", "intento"]).nullable(),
  createdAt: z.string(),
  updatedAt: z.string()
});

export const tenantSaveInputSchema = z.object({
  name: z.string().min(1),
  slug: z.string().min(1),
  status: z.enum(["active", "paused", "disabled"]),
  envJson: z.record(z.string()),
  flowOverrides: z.array(z.object({ flowName: z.string(), version: z.number() })),
  adapterBinding: z.enum(["rule", "intento"]).nullable()
});

export const tenantTestResultSchema = z.object({
  ok: z.boolean(),
  steps: z.array(z.object({
    name: z.string(),
    ok: z.boolean(),
    latencyMs: z.number(),
    detail: z.string().optional()
  })),
  error: z.string().optional()
});

export type TenantSummary = z.infer<typeof tenantSummarySchema>;
export type TenantDetail = z.infer<typeof tenantDetailSchema>;
export type TenantTestResult = z.infer<typeof tenantTestResultSchema>;

export const tenantBusinessContextSchema = z.object({
  tenantId: z.string(),
  businessContext: z.string(),
  updatedAt: z.string()
});

export const tenantBusinessContextInputSchema = z.object({ businessContext: z.string().max(8_000) });

export type TenantBusinessContext = z.infer<typeof tenantBusinessContextSchema>;
export type TenantBusinessContextInput = z.infer<typeof tenantBusinessContextInputSchema>;

export const tenantDialogueSettingsSchema = z.object({
  tenantId: z.string(),
  agentName: z.string(),
  greetingReply: z.string(),
  identityReplyTemplate: z.string(),
  askCustomerLastNamePrompt: z.string(),
  customerTitleSuffix: z.string(),
  collectCustomerLastName: z.boolean(),
  updatedAt: z.string()
});

export const tenantDialogueSettingsInputSchema = tenantDialogueSettingsSchema.omit({ tenantId: true, updatedAt: true });
export const greetingGenerateInputSchema = z.object({agentName: z.string().trim().min(1)});
export const greetingGenerateResultSchema = z.object({greetingReply: z.string().min(1)});

export const tenantTestMessageInputSchema = z.object({
  message: z.string().min(1),
  sessionId: z.string().min(1).optional()
});

export const tenantTestMessageResultSchema = z.object({
  ok: z.boolean(),
  tenantId: z.string(),
  sessionId: z.string(),
  reply: z.string(),
  state: z.record(z.unknown()),
  latencyMs: z.number()
});

export type TenantDialogueSettings = z.infer<typeof tenantDialogueSettingsSchema>;
export type TenantDialogueSettingsInput = z.infer<typeof tenantDialogueSettingsInputSchema>;
export type GreetingGenerateInput = z.infer<typeof greetingGenerateInputSchema>;
export type TenantTestMessageInput = z.infer<typeof tenantTestMessageInputSchema>;
export type TenantTestMessageResult = z.infer<typeof tenantTestMessageResultSchema>;

/* ------------------------------ conversations ------------------------------- */

export const conversationSummarySchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  userId: z.string(),
  status: z.string(),
  flowName: z.string().nullable(),
  intent: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string()
});

export const conversationEventSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  kind: z.string(),
  payload: z.record(z.unknown()),
  createdAt: z.string()
});

export type ConversationSummary = z.infer<typeof conversationSummarySchema>;
export type ConversationEvent = z.infer<typeof conversationEventSchema>;

/* ----------------------------- product import ------------------------------ */

export const productSourceKindSchema = z.enum(["taobao", "jd", "pdd", "1688", "custom_text", "store_api"]);

export const productImportCapabilitySchema = z.object({
  kind: productSourceKindSchema,
  enabled: z.boolean(),
  disabledReason: z.string().optional()
});

export const taobaoImportConfigSchema = z.object({
  shopUrl: z.string().url(),
  categoryUrls: z.array(z.string().url()),
  itemUrls: z.array(z.string().url()),
  maxItems: z.number().int().positive(),
  useCleaner: z.boolean()
});

export const productImportSourceInputSchema = z.object({
  kind: z.enum(["taobao", "store_api"]),
  name: z.string().min(1),
  url: z.string().url(),
  config: z.record(z.unknown()).optional(),
  syncIntervalMinutes: z.number().int().min(0).max(7 * 24 * 60).optional(),
  status: z.enum(["active", "inactive"]).default("active")
});

export const productImportSourceSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  kind: z.string(),
  name: z.string(),
  url: z.string().nullable(),
  config: z.record(z.unknown()),
  status: z.string(),
  lastJobId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  syncIntervalMinutes: z.number().nullable(),
  nextSyncAt: z.string().nullable(),
  lastSyncedAt: z.string().nullable()
});

export const productImportJobSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  sourceId: z.string().nullable(),
  kind: z.string(),
  status: z.enum(["pending", "running", "succeeded", "failed", "canceled"]),
  input: z.record(z.unknown()),
  summary: z.record(z.unknown()),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string()
});

export const productImportSnapshotSessionSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  kind: z.string(),
  status: z.string(),
  uploadToken: z.string().nullable(),
  uploadCode: z.string().nullable(),
  uploadUrl: z.string().nullable(),
  jobId: z.string().nullable(),
  lastError: z.string().nullable(),
  metadata: z.record(z.unknown()),
  uploads: z.array(z.object({
    id: z.string(),
    jobId: z.string(),
    sourceUrl: z.string(),
    title: z.string(),
    createdAt: z.string(),
    preview: z.array(z.object({
      id: z.string(),
      productId: z.string(),
      action: z.string(),
      confidence: z.string(),
      productName: z.string(),
      spec: z.string(),
      warnings: z.array(z.string())
    }))
  })),
  expiresAt: z.string(),
  usedAt: z.string().nullable(),
  createdAt: z.string()
});

export const productInputSchema = z.object({
  id: z.string(),
  category: z.string(),
  name: z.string(),
  spec: z.string(),
  description: z.string(),
  price: z.string(),
  stock: z.string(),
  status: z.enum(["active", "inactive"]),
  sortOrder: z.number(),
  attributes: z.record(z.unknown())
});

export const productFactSchema = z.object({
  key: z.string(),
  value: z.string(),
  source: z.enum(["structured", "dom", "derived", "manual"]),
  confidence: z.enum(["high", "medium", "low"]),
  answerable: z.boolean(),
  status: z.enum(["approved", "needs_review", "rejected"]),
  reason: z.string().optional(),
  originalValue: z.string().optional(),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional()
});

export const productSkuDetailSchema = z.object({
  skuId: z.string(),
  propPath: z.string(),
  options: z.array(z.object({ pid: z.string(), name: z.string(), vid: z.string(), value: z.string() })),
  price: z.string().optional(),
  priceTitle: z.string().optional(),
  promotionPrice: z.string().optional(),
  promotionPriceTitle: z.string().optional(),
  quantity: z.number().optional(),
  quantityText: z.string().optional(),
  available: z.boolean(),
  logisticsTime: z.string().optional(),
  note: z.string().optional()
});

export const productSchema = productInputSchema.extend({
  tenantId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string()
});

export const productManualTemplateSchema = z.object({
  id: z.string(),
  scope: z.enum(["system", "account"]),
  tenantId: z.string().nullable(),
  ownerAccountId: z.string().nullable(),
  name: z.string(),
  itemType: z.enum(["product", "service"]),
  content: z.string(),
  status: z.enum(["active", "inactive"]),
  createdAt: z.string(),
  updatedAt: z.string()
});

export const productManualTemplateInputSchema = z.object({
  name: z.string().trim().min(1),
  itemType: z.enum(["product", "service"]),
  content: z.string().trim().min(1)
});

export const productUpdateInputSchema = productInputSchema.omit({ id: true }).partial();

export const productImportPreviewUpdateInputSchema = z.object({
  product: productInputSchema,
  warnings: z.array(z.string()).optional()
});

export const productImportPreviewItemSchema = z.object({
  id: z.string(),
  jobId: z.string(),
  tenantId: z.string(),
  productId: z.string(),
  action: z.enum(["create", "update", "skip_locked", "invalid"]),
  confidence: z.enum(["high", "medium", "low"]),
  product: productInputSchema,
  existingProduct: z.record(z.unknown()).nullable(),
  diff: z.record(z.unknown()),
  warnings: z.array(z.unknown()),
  sourceUrl: z.string().nullable(),
  createdAt: z.string()
});

export const productApplyResultSchema = z.object({ ok: z.boolean(), appliedCount: z.number() });

export type ProductImportCapability = z.infer<typeof productImportCapabilitySchema>;
export type ProductImportSourceInput = z.infer<typeof productImportSourceInputSchema>;
export type ProductImportSource = z.infer<typeof productImportSourceSchema>;
export type ProductImportJob = z.infer<typeof productImportJobSchema>;
export type ProductImportSnapshotSession = z.infer<typeof productImportSnapshotSessionSchema>;
export type ProductImportPreviewItem = z.infer<typeof productImportPreviewItemSchema>;
export type ProductInput = z.infer<typeof productInputSchema>;
export type Product = z.infer<typeof productSchema>;
export type ProductUpdateInput = z.infer<typeof productUpdateInputSchema>;
export type ProductManualTemplate = z.infer<typeof productManualTemplateSchema>;
export type ProductManualTemplateInput = z.infer<typeof productManualTemplateInputSchema>;
export type ProductFact = z.infer<typeof productFactSchema>;
export type ProductSkuDetail = z.infer<typeof productSkuDetailSchema>;

/* -------------------------------- channels --------------------------------- */

export const channelTypeSchema = z.enum(["libredesk", "omnipulse", "feishu", "wecom_kf", "wechat_official", "telegram", "api"]);

export const channelCapabilitySchema = z.object({
  channel: z.string(),
  label: z.string(),
  enabled: z.boolean(),
  disabledReason: z.string().optional()
});

export const channelConfigSchema = z.object({
  tenantId: z.string(),
  channel: z.string(),
  externalTenantId: z.string().nullable(),
  inboxId: z.string().nullable(),
  status: z.string(),
  config: z.record(z.unknown()),
  hasWebhookSecret: z.boolean(),
  hasApiCredentials: z.boolean(),
  hasVerificationToken: z.boolean().optional(),
  hasAppCredentials: z.boolean().optional(),
  hasCallbackToken: z.boolean().optional(),
  hasEncodingAesKey: z.boolean().optional(),
  hasCorpCredentials: z.boolean().optional(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable()
});

export const feishuWsStatusSchema = z.object({
  tenantId: z.string(),
  appId: z.string().optional(),
  mode: z.enum(["webhook", "websocket"]),
  connected: z.boolean(),
  startedAt: z.string().optional(),
  lastConnectedAt: z.string().optional(),
  lastEventAt: z.string().optional(),
  lastError: z.string().optional()
});

export const feishuWsVerifyInputSchema = z.object({
  status: z.enum(["active", "inactive"]),
  mode: z.enum(["webhook", "websocket"]),
  appId: z.string().optional(),
  appSecret: z.string().optional(),
  apiBaseUrl: z.string().optional()
});

export const feishuWsVerifyResultSchema = z.object({
  tenantId: z.string(),
  mode: z.enum(["webhook", "websocket"]),
  connected: z.boolean(),
  code: z.string().optional(),
  message: z.string().optional(),
  appId: z.string().optional(),
  domain: z.string().optional(),
  sdkState: z.string().optional(),
  lastConnectedAt: z.string().optional()
});

export const feishuSendTestInputSchema = z.object({
  receiveId: z.string().min(1),
  receiveIdType: z.enum(["chat_id", "open_id", "user_id", "union_id", "email"]),
  content: z.string().min(1)
});

export const feishuSendTestResultSchema = z.object({ ok: z.boolean() });

export const channelSecretRevealInputSchema = z.object({
  field: z.enum(["webhookSecret", "apiKey", "apiSecret", "appSecret", "corpSecret", "callbackToken", "encodingAesKey"]),
  password: z.string().min(1)
});

export const channelSecretRevealResultSchema = z.object({ value: z.string().min(1) });

export const channelSaveInputSchema = z.object({
  channel: channelTypeSchema,
  externalTenantId: z.string().min(1).nullable().optional(),
  inboxId: z.string().min(1).nullable().optional(),
  status: z.enum(["active", "inactive"]),
  config: z.object({
    webhookSecret: z.string().optional(),
    clearWebhookSecret: z.boolean().optional(),
    verificationToken: z.string().optional(),
    clearVerificationToken: z.boolean().optional(),
    apiBaseUrl: z.string().url().optional(),
    apiKey: z.string().optional(),
    apiSecret: z.string().optional(),
    clearApiCredentials: z.boolean().optional(),
    appId: z.string().optional(),
    appSecret: z.string().optional(),
    clearAppCredentials: z.boolean().optional(),
    corpId: z.string().optional(),
    corpSecret: z.string().optional(),
    clearCorpCredentials: z.boolean().optional(),
    callbackToken: z.string().optional(),
    clearCallbackToken: z.boolean().optional(),
    encodingAesKey: z.string().optional(),
    clearEncodingAesKey: z.boolean().optional(),
    openKfId: z.string().optional(),
    receiveIdType: z.string().optional(),
    sendTimeoutMs: z.number().int().positive().optional(),
    mode: z.enum(["webhook", "websocket"]).optional(),
    extra: z.record(z.unknown()).default({})
  })
});

export type ChannelCapability = z.infer<typeof channelCapabilitySchema>;
export type ChannelConfig = z.infer<typeof channelConfigSchema>;
export type ChannelSecretRevealInput = z.infer<typeof channelSecretRevealInputSchema>;
export type ChannelSaveInput = z.infer<typeof channelSaveInputSchema>;
export type FeishuWsStatus = z.infer<typeof feishuWsStatusSchema>;
export type FeishuWsVerifyInput = z.infer<typeof feishuWsVerifyInputSchema>;
export type FeishuWsVerifyResult = z.infer<typeof feishuWsVerifyResultSchema>;
export type FeishuSendTestInput = z.infer<typeof feishuSendTestInputSchema>;
