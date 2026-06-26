import { api } from "./api";
import {
  flowCreateInputSchema, flowDetailSchema, flowDefinitionSummarySchema, flowSaveInputSchema,
  flowRevertInputSchema, flowValidationResultSchema,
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
  type HealthStatus, type Overview
} from "./contracts";
import { z } from "zod";

/*
 * Typed Admin API endpoints (PLAN.md §4). Wraps the generic api verbs with the
 * matching zod contract so every call site is statically typed and validated.
 */

const optionalArray = <T>(schema: z.ZodType<T>) => schema;

export const adminEndpoints = {
  /* health / overview */
  health: (signal?: AbortSignal) => api.get("/health", healthStatusSchema, signal),
  overview: (signal?: AbortSignal) => api.get("/overview", overviewSchema, signal),

  /* flows */
  listFlows: (signal?: AbortSignal) => api.get("/flows", optionalArray(z.array(flowDefinitionSummarySchema)), signal),
  getFlow: (id: string, signal?: AbortSignal) => api.get(`/flows/${encodeURIComponent(id)}`, flowDetailSchema, signal),
  createFlow: (input: z.infer<typeof flowCreateInputSchema>) =>
    api.post("/flows", flowDetailSchema, input),
  saveFlow: (id: string, input: z.infer<typeof flowSaveInputSchema>) =>
    api.put(`/flows/${encodeURIComponent(id)}`, flowDetailSchema, input),
  validateFlow: (id: string) =>
    api.post(`/flows/${encodeURIComponent(id)}/validate`, flowValidationResultSchema),
  publishFlow: (id: string) =>
    api.post(`/flows/${encodeURIComponent(id)}/publish`, flowDetailSchema),
  revertFlow: (id: string, input: z.infer<typeof flowRevertInputSchema>) =>
    api.post(`/flows/${encodeURIComponent(id)}/revert`, flowDetailSchema, input),

  /* intents */
  getIntentRouting: (signal?: AbortSignal) => api.get("/intents/routing", intentRoutingSchema, signal),
  putIntentRouting: (input: IntentRouting) => api.put("/intents/routing", intentRoutingSchema, input),
  recognizeIntent: (input: z.infer<typeof intentRecognizeInputSchema>) =>
    api.post("/intents/recognize", intentRecognizeResultSchema, input),

  /* tools */
  listTools: (signal?: AbortSignal) => api.get("/tools", optionalArray(z.array(toolDefinitionSchema)), signal),
  createTool: (input: z.infer<typeof toolCreateInputSchema>) =>
    api.post("/tools", toolDefinitionSchema, input),
  testTool: (name: string, input: z.infer<typeof toolTestInputSchema>) =>
    api.post(`/tools/${encodeURIComponent(name)}/test`, toolTestResultSchema, input),

  /* providers */
  getLlmProvider: (signal?: AbortSignal) => api.get("/providers/llm", llmProviderConfigSchema, signal),
  putLlmProvider: (input: LlmProviderConfig) => api.put("/providers/llm", llmProviderConfigSchema, input),
  testLlmSlot: (input: z.infer<typeof llmSlotTestInputSchema>) =>
    api.post("/providers/llm/test", providerTestResultSchema, input),
  getKnowledgeProvider: (signal?: AbortSignal) =>
    api.get("/providers/knowledge", knowledgeProviderConfigSchema, signal),
  putKnowledgeProvider: (input: KnowledgeProviderConfig) =>
    api.put("/providers/knowledge", knowledgeProviderConfigSchema, input),
  testKnowledge: (input: z.infer<typeof knowledgeTestInputSchema>) =>
    api.post("/providers/knowledge/test", providerTestResultSchema, input),

  /* tenants */
  listTenants: (signal?: AbortSignal) =>
    api.get("/tenants", optionalArray(z.array(tenantSummarySchema)), signal),
  getTenant: (id: string, signal?: AbortSignal) =>
    api.get(`/tenants/${encodeURIComponent(id)}`, tenantDetailSchema, signal),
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
  FlowDefinitionSummary, FlowDetail, FlowValidationResult,
  IntentRouting, IntentRecognizeResult,
  ToolDefinition, ToolTestResult,
  LlmProviderConfig, KnowledgeProviderConfig, ProviderTestResult,
  TenantSummary, TenantDetail, TenantTestResult,
  ConversationSummary, ConversationEvent,
  HealthStatus, Overview
};