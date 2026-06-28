import { api } from "./api";
import {
  authMeSchema, loginInputSchema, okSchema,
  flowCreateInputSchema, flowDetailSchema, flowDefinitionSummarySchema, flowSaveInputSchema,
  flowRevertInputSchema, flowValidateInputSchema, flowValidationResultSchema,
  intentRecognizeInputSchema, intentRecognizeResultSchema, intentRoutingSchema,
  toolDefinitionSchema, toolCreateInputSchema, toolTestInputSchema, toolTestResultSchema,
  llmProviderConfigSchema, llmSlotTestInputSchema, knowledgeProviderConfigSchema,
  knowledgeTestInputSchema, providerTestResultSchema,
  tenantDetailSchema, tenantSaveInputSchema, tenantSummarySchema, tenantTestResultSchema,
  conversationEventSchema, conversationSummarySchema,
  healthStatusSchema, overviewSchema,
  type FlowDefinitionSummary, type FlowDetail, type FlowValidationResult,
  type IntentRouting, type IntentRecognizeResult,
  type ToolDefinition, type ToolTestResult,
  type LlmProviderConfig, type KnowledgeProviderConfig, type ProviderTestResult,
  type TenantSummary, type TenantDetail, type TenantTestResult,
  type ConversationSummary, type ConversationEvent,
  type HealthStatus, type Overview, type AuthMe, type LoginInput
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

  /* health / overview */
  health: (signal?: AbortSignal) => api.get("/health", healthStatusSchema, signal),
  overview: (tenantId?: string, signal?: AbortSignal) => api.get(withTenant("/overview", tenantId), overviewSchema, signal),

  /* flows */
  listFlows: (tenantId?: string, signal?: AbortSignal) => api.get(withTenant("/flows", tenantId), optionalArray(z.array(flowDefinitionSummarySchema)), signal),
  getFlow: (id: string, signal?: AbortSignal) => api.get(`/flows/${encodeURIComponent(id)}`, flowDetailSchema, signal),
  createFlow: (input: z.infer<typeof flowCreateInputSchema>, tenantId?: string) =>
    api.post(withTenant("/flows", tenantId), flowDetailSchema, input),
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
  testTool: (name: string, input: z.infer<typeof toolTestInputSchema>, tenantId?: string) =>
    api.post(withTenant(`/tools/${encodeURIComponent(name)}/test`, tenantId), toolTestResultSchema, input),

  /* providers */
  getLlmProvider: (tenantId?: string, signal?: AbortSignal) => api.get(withTenant("/providers/llm", tenantId), llmProviderConfigSchema, signal),
  putLlmProvider: (input: LlmProviderConfig, tenantId?: string) => api.put(withTenant("/providers/llm", tenantId), llmProviderConfigSchema, input),
  testLlmSlot: (input: z.infer<typeof llmSlotTestInputSchema>, tenantId?: string) =>
    api.post(withTenant("/providers/llm/test", tenantId), providerTestResultSchema, input),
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

  /* conversations (read-only minimal replay) */
  listConversations: (tenantId: string | undefined, signal?: AbortSignal) => {
    const qs = tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : "";
    return api.get(`/conversations${qs}`, optionalArray(z.array(conversationSummarySchema)), signal);
  },
  listConversationEvents: (conversationId: string, signal?: AbortSignal) =>
    api.get(`/conversations/${encodeURIComponent(conversationId)}/events`,
      optionalArray(z.array(conversationEventSchema)), signal)
};

export type {
  AuthMe,
  FlowDefinitionSummary, FlowDetail, FlowValidationResult,
  IntentRouting, IntentRecognizeResult,
  ToolDefinition, ToolTestResult,
  LlmProviderConfig, KnowledgeProviderConfig, ProviderTestResult,
  TenantSummary, TenantDetail, TenantTestResult,
  ConversationSummary, ConversationEvent,
  HealthStatus, Overview
};
