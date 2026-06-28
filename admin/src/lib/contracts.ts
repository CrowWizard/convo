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
  health: healthStatusSchema,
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

export type AdminAccountMe = z.infer<typeof adminAccountMeSchema>;
export type LoginInput = z.infer<typeof loginInputSchema>;
export type AuthMe = z.infer<typeof authMeSchema>;

/* ---------------------------------- flows ----------------------------------- */

export const flowStateDefinitionSchema = z.object({
  slot: z.string().min(1).optional(),
  prompt: z.string().min(1).optional(),
  next: z.string().min(1).optional(),
  transitions: z.record(z.string().min(1)).optional(),
  tool: z.object({ name: z.string().min(1), input: z.record(z.unknown()) }).optional(),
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
    temperature: z.number().optional(),
    maxAttempts: z.number().optional(),
    queryExpansion: z.boolean().optional()
  }),
  rules: z.array(intentRuleSchema)
});

export const intentRecognizeInputSchema = z.object({
  text: z.string().min(1),
  adapter: z.enum(["rule", "intento"]).optional()
});
export const intentRecognizeResultSchema = z.object({
  ok: z.boolean(),
  intent: z.string().optional(),
  confidence: z.number().optional(),
  data: z.record(z.unknown()).optional(),
  replyHint: z.string().optional(),
  error: z.string().optional(),
  latencyMs: z.number()
});

export type IntentRule = z.infer<typeof intentRuleSchema>;
export type IntentRouting = z.infer<typeof intentRoutingSchema>;
export type IntentRecognizeResult = z.infer<typeof intentRecognizeResultSchema>;

/* ---------------------------------- tools ----------------------------------- */

export const toolDefinitionSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  name: z.string().min(1),
  description: z.string(),
  builtIn: z.boolean(),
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

export const llmProviderConfigSchema = z.object({
  tenantId: z.string(),
  endpoint: z.string().min(1),
  model: z.string().min(1),
  apiKey: z.string().optional(),
  hasApiKey: z.boolean().optional(),
  clearApiKey: z.boolean().optional(),
  timeoutMs: z.number().int().positive(),
  temperature: z.number().optional(),
  extra: z.record(z.unknown())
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

export const llmSlotTestInputSchema = z.object({ text: z.string().min(1), slots: z.array(z.string()) });
export const knowledgeTestInputSchema = z.object({ query: z.string().min(1) });

export const providerTestResultSchema = z.object({
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: z.string().optional(),
  latencyMs: z.number()
});

export type LlmProviderConfig = z.infer<typeof llmProviderConfigSchema>;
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
  llmProviderId: z.string().nullable(),
  knowledgeProviderId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string()
});

export const tenantSaveInputSchema = z.object({
  name: z.string().min(1),
  slug: z.string().min(1),
  status: z.enum(["active", "paused", "disabled"]),
  envJson: z.record(z.string()),
  flowOverrides: z.array(z.object({ flowName: z.string(), version: z.number() })),
  adapterBinding: z.enum(["rule", "intento"]).nullable(),
  llmProviderId: z.string().nullable(),
  knowledgeProviderId: z.string().nullable()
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
