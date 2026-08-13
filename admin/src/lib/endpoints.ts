import { api } from "./api";
import {
  authMeSchema, loginInputSchema, okSchema,
  adminAccountCreateInputSchema, adminAccountResetPasswordInputSchema, adminAccountSchema,
  adminAccountUpdateInputSchema,
  flowCreateInputSchema, flowDetailSchema, flowDefinitionSummarySchema, flowSaveInputSchema,
  flowRevertInputSchema, flowValidateInputSchema, flowValidationResultSchema,
  recommendedServiceDraftResultSchema,
  intentRecognizeInputSchema, intentRecognizeResultSchema, intentRoutingSchema,
  toolDefinitionSchema, toolCreateInputSchema, toolTestInputSchema, toolTestResultSchema,
  platformLlmStatusSchema, platformLlmTestInputSchema, knowledgeProviderConfigSchema,
  knowledgeTestInputSchema, providerTestResultSchema,
  tenantDetailSchema, tenantSaveInputSchema, tenantSummarySchema, tenantTestResultSchema,
  tenantBusinessContextInputSchema, tenantBusinessContextSchema,
  tenantDialogueSettingsInputSchema, tenantDialogueSettingsSchema,
  greetingGenerateInputSchema, greetingGenerateResultSchema,
  tenantTestMessageInputSchema, tenantTestMessageResultSchema,
  conversationEventSchema, conversationSummarySchema,
  productApplyResultSchema, productImportCapabilitySchema, productImportJobSchema,
  productImportPreviewItemSchema, productImportSourceInputSchema, productImportSourceSchema,
  productImportPreviewUpdateInputSchema,
  productImportSnapshotSessionSchema, productInputSchema, productSchema, productUpdateInputSchema,
  productManualTemplateInputSchema, productManualTemplateSchema,
  channelCapabilitySchema, channelConfigSchema, channelSaveInputSchema, channelSecretRevealInputSchema,
  channelSecretRevealResultSchema, feishuWsStatusSchema,
  feishuWsVerifyInputSchema, feishuWsVerifyResultSchema, feishuSendTestInputSchema, feishuSendTestResultSchema,
  healthStatusSchema, overviewSchema,
  type FlowDefinitionSummary, type FlowDetail, type FlowValidationResult,
  type RecommendedServiceDraftResult,
  type IntentRouting, type IntentRecognizeResult,
  type ToolDefinition, type ToolTestResult,
  type PlatformLlmStatus, type KnowledgeProviderConfig, type ProviderTestResult,
  type TenantSummary, type TenantDetail, type TenantTestResult, type TenantBusinessContextInput,
  type TenantDialogueSettingsInput, type GreetingGenerateInput, type TenantTestMessageInput, type TenantTestMessageResult,
  type ConversationSummary, type ConversationEvent,
  type Product, type ProductInput, type ProductImportJob, type ProductImportSnapshotSession,
  type ProductManualTemplateInput,
  type ProductImportSourceInput, type ProductImportSource, type ProductUpdateInput, type ProductImportPreviewItem,
  type ChannelConfig, type ChannelSaveInput, type ChannelSecretRevealInput, type FeishuWsStatus,
  type FeishuWsVerifyInput, type FeishuWsVerifyResult, type FeishuSendTestInput,
  type HealthStatus, type Overview, type AuthMe, type LoginInput, type AdminAccountCreateInput,
  type AdminAccountUpdateInput, type TenantApplication, type TenantApplicationCreateInput,
  tenantApplicationSchema, tenantApplicationCreateInputSchema, tenantApplicationCreateResultSchema
} from "./contracts";
import { z } from "zod";

/*
 * Typed Admin API endpoints (PLAN.md §4). Wraps the generic api verbs with the
 * matching zod contract so every call site is statically typed and validated.
 */

const optionalArray = <T>(schema: z.ZodType<T>) => schema;

function withTenant(path: string, tenantId?: string): string {
  if (!tenantId) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}tenantId=${encodeURIComponent(tenantId)}`;
}

export const adminEndpoints = {
  /* auth */
  me: (signal?: AbortSignal) => api.get("/auth/me", authMeSchema, signal),
  login: (input: LoginInput) => api.post("/auth/login", authMeSchema, loginInputSchema.parse(input)),
  logout: () => api.post("/auth/logout", okSchema),

  /* accounts */
  listAccounts: (tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant("/accounts", tenantId), optionalArray(z.array(adminAccountSchema)), signal),
  createAccount: (input: AdminAccountCreateInput) =>
    api.post("/accounts", adminAccountSchema, adminAccountCreateInputSchema.parse(input)),
  updateAccount: (id: string, input: AdminAccountUpdateInput) =>
    api.put(`/accounts/${encodeURIComponent(id)}`, adminAccountSchema, adminAccountUpdateInputSchema.parse(input)),
  resetAccountPassword: (id: string, password: string) =>
    api.post(`/accounts/${encodeURIComponent(id)}/reset-password`, okSchema, adminAccountResetPasswordInputSchema.parse({ password })),

  /* health / overview */
  health: (signal?: AbortSignal) => api.get("/health", healthStatusSchema, signal),
  overview: (tenantId?: string, signal?: AbortSignal) => api.get(withTenant("/overview", tenantId), overviewSchema, signal),

  /* flows */
  listFlows: (tenantId?: string, signal?: AbortSignal) => api.get(withTenant("/flows", tenantId), optionalArray(z.array(flowDefinitionSummarySchema)), signal),
  getFlow: (id: string, signal?: AbortSignal) => api.get(`/flows/${encodeURIComponent(id)}`, flowDetailSchema, signal),
  createFlow: (input: z.infer<typeof flowCreateInputSchema>, tenantId?: string) =>
    api.post(withTenant("/flows", tenantId), flowDetailSchema, input),
  createRecommendedServiceDrafts: (tenantId?: string): Promise<RecommendedServiceDraftResult> =>
    api.post(withTenant("/flows/recommended-service-drafts", tenantId), recommendedServiceDraftResultSchema, {}),
  saveFlow: (id: string, input: z.infer<typeof flowSaveInputSchema>) =>
    api.put(`/flows/${encodeURIComponent(id)}`, flowDetailSchema, input),
  validateFlow: (id: string, input: z.infer<typeof flowValidateInputSchema>) =>
    api.post(`/flows/${encodeURIComponent(id)}/validate`, flowValidationResultSchema, input),
  publishFlow: (id: string) =>
    api.post(`/flows/${encodeURIComponent(id)}/publish`, flowDetailSchema),
  revertFlow: (id: string, input: z.infer<typeof flowRevertInputSchema>) =>
    api.post(`/flows/${encodeURIComponent(id)}/revert`, flowDetailSchema, input),

  /* intents */
  getIntentRouting: (tenantId?: string, signal?: AbortSignal) => api.get(withTenant("/intents/routing", tenantId), intentRoutingSchema, signal),
  putIntentRouting: (input: IntentRouting, tenantId?: string) => api.put(withTenant("/intents/routing", tenantId), intentRoutingSchema, input),
  recognizeIntent: (input: z.infer<typeof intentRecognizeInputSchema>, tenantId?: string) =>
    api.post(withTenant("/intents/recognize", tenantId), intentRecognizeResultSchema, input),

  /* tools */
  listTools: (tenantId?: string, signal?: AbortSignal) => api.get(withTenant("/tools", tenantId), optionalArray(z.array(toolDefinitionSchema)), signal),
  createTool: (input: z.infer<typeof toolCreateInputSchema>, tenantId?: string) =>
    api.post(withTenant("/tools", tenantId), toolDefinitionSchema, input),
  updateTool: (name: string, input: z.infer<typeof toolCreateInputSchema>, tenantId?: string) =>
    api.put(withTenant(`/tools/${encodeURIComponent(name)}`, tenantId), toolDefinitionSchema, input),
  testTool: (name: string, input: z.infer<typeof toolTestInputSchema>, tenantId?: string) =>
    api.post(withTenant(`/tools/${encodeURIComponent(name)}/test`, tenantId), toolTestResultSchema, input),

  /* providers */
  getPlatformLlmStatus: (signal?: AbortSignal) => api.get("/providers/llm", platformLlmStatusSchema, signal),
  testPlatformLlm: (input: z.infer<typeof platformLlmTestInputSchema>) =>
    api.post("/providers/llm/test", providerTestResultSchema, input),
  getKnowledgeProvider: (tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant("/providers/knowledge", tenantId), knowledgeProviderConfigSchema, signal),
  putKnowledgeProvider: (input: KnowledgeProviderConfig, tenantId?: string) =>
    api.put(withTenant("/providers/knowledge", tenantId), knowledgeProviderConfigSchema, input),
  testKnowledge: (input: z.infer<typeof knowledgeTestInputSchema>, tenantId?: string) =>
    api.post(withTenant("/providers/knowledge/test", tenantId), providerTestResultSchema, input),

  /* tenants */
  listTenants: (signal?: AbortSignal) =>
    api.get("/tenants", optionalArray(z.array(tenantSummarySchema)), signal),
  getTenant: (id: string, signal?: AbortSignal) =>
    api.get(`/tenants/${encodeURIComponent(id)}`, tenantDetailSchema, signal),
  postTenant: (input: z.infer<typeof tenantSaveInputSchema>) =>
    api.post("/tenants", tenantDetailSchema, input),
  putTenant: (id: string, input: z.infer<typeof tenantSaveInputSchema>) =>
    api.put(`/tenants/${encodeURIComponent(id)}`, tenantDetailSchema, input),
  testTenant: (id: string) =>
    api.post(`/tenants/${encodeURIComponent(id)}/test`, tenantTestResultSchema),
  getTenantBusinessContext: (tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant("/tenant-context", tenantId), tenantBusinessContextSchema, signal),
  putTenantBusinessContext: (input: TenantBusinessContextInput, tenantId?: string) =>
    api.put(withTenant("/tenant-context", tenantId), tenantBusinessContextSchema, tenantBusinessContextInputSchema.parse(input)),
  getTenantDialogueSettings: (tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant("/tenant-test/settings", tenantId), tenantDialogueSettingsSchema, signal),
  putTenantDialogueSettings: (input: TenantDialogueSettingsInput, tenantId?: string) =>
    api.put(withTenant("/tenant-test/settings", tenantId), tenantDialogueSettingsSchema, tenantDialogueSettingsInputSchema.parse(input)),
  generateTenantGreeting: (input: GreetingGenerateInput, tenantId?: string) =>
    api.post(withTenant("/tenant-test/greeting/generate", tenantId), greetingGenerateResultSchema,
      greetingGenerateInputSchema.parse(input)),
  sendTenantTestMessage: (input: TenantTestMessageInput, tenantId?: string) =>
    api.post(withTenant("/tenant-test/messages", tenantId), tenantTestMessageResultSchema, tenantTestMessageInputSchema.parse(input)),
  listTenantTestConversations: (tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant("/tenant-test/conversations", tenantId), optionalArray(z.array(conversationSummarySchema)), signal),
  deleteTenantTestConversation: (conversationId: string, tenantId?: string) =>
    api.del(withTenant(`/tenant-test/conversations/${encodeURIComponent(conversationId)}`, tenantId), okSchema),

  /* applications */
  listTenantApplications: (tenantId?: string, signal?: AbortSignal): Promise<TenantApplication[]> =>
    api.get(withTenant("/applications", tenantId), optionalArray(z.array(tenantApplicationSchema)), signal),
  createTenantApplication: (input: TenantApplicationCreateInput, tenantId?: string) =>
    api.post(withTenant("/applications", tenantId), tenantApplicationCreateResultSchema, tenantApplicationCreateInputSchema.parse(input)),
  deleteTenantApplication: (id: string, tenantId?: string) =>
    api.del(withTenant(`/applications/${encodeURIComponent(id)}`, tenantId), okSchema),

  /* conversations (read-only minimal replay) */
  listConversations: (tenantId: string | undefined, signal?: AbortSignal) => {
    const qs = tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : "";
    return api.get(`/conversations${qs}`, optionalArray(z.array(conversationSummarySchema)), signal);
  },
  listConversationEvents: (conversationId: string, signal?: AbortSignal) =>
    api.get(`/conversations/${encodeURIComponent(conversationId)}/events`,
      optionalArray(z.array(conversationEventSchema)), signal),

  /* products */
  listProducts: (tenantId: string | undefined, filters: { q?: string; category?: string; status?: string } = {}, signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (tenantId) params.set("tenantId", tenantId);
    if (filters.q) params.set("q", filters.q);
    if (filters.category) params.set("category", filters.category);
    if (filters.status) params.set("status", filters.status);
    const qs = params.toString();
    return api.get(`/products${qs ? `?${qs}` : ""}`, optionalArray(z.array(productSchema)), signal);
  },
  getProduct: (id: string, tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant(`/products/${encodeURIComponent(id)}`, tenantId), productSchema, signal),
  createProduct: (input: ProductInput, tenantId?: string) =>
    api.post(withTenant("/products", tenantId), productSchema, productInputSchema.parse(input)),
  listProductManualTemplates: (tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant("/product-manual-templates", tenantId), optionalArray(z.array(productManualTemplateSchema)), signal),
  createProductManualTemplate: (input: ProductManualTemplateInput, tenantId?: string) =>
    api.post(withTenant("/product-manual-templates", tenantId), productManualTemplateSchema, productManualTemplateInputSchema.parse(input)),
  updateProductManualTemplate: (id: string, input: ProductManualTemplateInput, tenantId?: string) =>
    api.put(
      withTenant(`/product-manual-templates/${encodeURIComponent(id)}`, tenantId),
      productManualTemplateSchema,
      productManualTemplateInputSchema.parse(input)
    ),
  updateProduct: (id: string, input: ProductUpdateInput, tenantId?: string) =>
    api.put(withTenant(`/products/${encodeURIComponent(id)}`, tenantId), productSchema, productUpdateInputSchema.parse(input)),
  inactiveProduct: (id: string, tenantId?: string) =>
    api.post(withTenant(`/products/${encodeURIComponent(id)}/inactive`, tenantId), productSchema),
  lockProduct: (id: string, tenantId?: string) =>
    api.post(withTenant(`/products/${encodeURIComponent(id)}/lock`, tenantId), productSchema),
  unlockProduct: (id: string, tenantId?: string) =>
    api.post(withTenant(`/products/${encodeURIComponent(id)}/unlock`, tenantId), productSchema),

  listProductImportCapabilities: (signal?: AbortSignal) =>
    api.get("/product-import/capabilities", optionalArray(z.array(productImportCapabilitySchema)), signal),
  listProductImportSources: (tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant("/product-import/sources", tenantId), optionalArray(z.array(productImportSourceSchema)), signal),
  runProductImport: (input: ProductImportSourceInput, tenantId?: string) =>
    api.post(withTenant("/product-import/run", tenantId), productImportJobSchema, productImportSourceInputSchema.parse(input)),
  saveProductSync: (input: ProductImportSourceInput, tenantId?: string) =>
    api.put(withTenant("/product-import/sync", tenantId), productImportSourceSchema, productImportSourceInputSchema.parse(input)),
  runProductImportSource: (id: string) =>
    api.post(`/product-import/sources/${encodeURIComponent(id)}/run`, productImportJobSchema),
  createProductImportSnapshotSession: (input: { expiresInMinutes?: number }, tenantId?: string) =>
    api.post(withTenant("/product-import/snapshot-sessions", tenantId), productImportSnapshotSessionSchema, input),
  listProductImportSnapshotSessions: (tenantId?: string, signal?: AbortSignal) =>
    api.get(
      withTenant("/product-import/snapshot-sessions", tenantId),
      optionalArray(z.array(productImportSnapshotSessionSchema)),
      signal
    ),
  cancelProductImportSnapshotSession: (id: string) =>
    api.post(`/product-import/snapshot-sessions/${encodeURIComponent(id)}/cancel`, productImportSnapshotSessionSchema),
  listProductImportJobs: (tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant("/product-import/jobs", tenantId), optionalArray(z.array(productImportJobSchema)), signal),
  getProductImportJob: (id: string, signal?: AbortSignal) =>
    api.get(`/product-import/jobs/${encodeURIComponent(id)}`, productImportJobSchema, signal),
  getProductImportPreview: (id: string, signal?: AbortSignal) =>
    api.get(`/product-import/jobs/${encodeURIComponent(id)}/preview`, optionalArray(z.array(productImportPreviewItemSchema)), signal),
  updateProductImportPreviewItem: (jobId: string, previewItemId: string, input: { product: ProductImportPreviewItem["product"]; warnings?: string[] }) =>
    api.put(
      `/product-import/jobs/${encodeURIComponent(jobId)}/preview/${encodeURIComponent(previewItemId)}`,
      productImportPreviewItemSchema,
      productImportPreviewUpdateInputSchema.parse(input)
    ),
  applyProductImportJob: (id: string) =>
    api.post(`/product-import/jobs/${encodeURIComponent(id)}/apply`, productApplyResultSchema),
  cancelProductImportJob: (id: string) =>
    api.post(`/product-import/jobs/${encodeURIComponent(id)}/cancel`, productImportJobSchema),

  /* channels */
  listChannelCapabilities: (signal?: AbortSignal) =>
    api.get("/channels/capabilities", optionalArray(z.array(channelCapabilitySchema)), signal),
  listChannelConfigs: (tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant("/channels", tenantId), optionalArray(z.array(channelConfigSchema)), signal),
  getChannelConfig: (channel: string, tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant(`/channels/${encodeURIComponent(channel)}`, tenantId), channelConfigSchema, signal),
  getFeishuWsStatus: (tenantId?: string, signal?: AbortSignal) =>
    api.get(withTenant("/channels/feishu/ws/status", tenantId), feishuWsStatusSchema, signal),
  verifyFeishuWsConnection: (input: FeishuWsVerifyInput, tenantId?: string) =>
    api.post(withTenant("/channels/feishu/ws/verify", tenantId), feishuWsVerifyResultSchema, feishuWsVerifyInputSchema.parse(input)),
  connectFeishuWs: (input: FeishuWsVerifyInput, tenantId?: string) =>
    api.post(withTenant("/channels/feishu/ws/connect", tenantId), feishuWsVerifyResultSchema, feishuWsVerifyInputSchema.parse(input)),
  disconnectFeishuWs: (tenantId?: string) =>
    api.post(withTenant("/channels/feishu/ws/disconnect", tenantId), feishuWsStatusSchema),
  sendFeishuTestMessage: (input: FeishuSendTestInput, tenantId?: string) =>
    api.post(withTenant("/channels/feishu/send-test", tenantId), feishuSendTestResultSchema, feishuSendTestInputSchema.parse(input)),
  revealChannelSecret: (channel: string, input: ChannelSecretRevealInput, tenantId?: string) =>
    api.post(
      withTenant(`/channels/${encodeURIComponent(channel)}/secret`, tenantId),
      channelSecretRevealResultSchema,
      channelSecretRevealInputSchema.parse(input)
    ),
  saveChannelConfig: (channel: string, input: ChannelSaveInput, tenantId?: string) =>
    api.put(withTenant(`/channels/${encodeURIComponent(channel)}`, tenantId), channelConfigSchema, channelSaveInputSchema.parse(input))
};

export type {
  AuthMe,
  FlowDefinitionSummary, FlowDetail, FlowValidationResult, RecommendedServiceDraftResult,
  IntentRouting, IntentRecognizeResult,
  ToolDefinition, ToolTestResult,
  PlatformLlmStatus, KnowledgeProviderConfig, ProviderTestResult,
  TenantSummary, TenantDetail, TenantTestResult, TenantTestMessageResult,
  ConversationSummary, ConversationEvent,
  Product, ProductImportJob, ProductImportSnapshotSession, ProductImportSource, ChannelConfig, ChannelSecretRevealInput, FeishuWsStatus,
  FeishuWsVerifyInput, FeishuWsVerifyResult, FeishuSendTestInput,
  HealthStatus, Overview
};
