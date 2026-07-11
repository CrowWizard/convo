import { z } from "zod";
import {
  commercialClaimSchema,
  commercialEvidenceSchema,
  type CommercialEvidence
} from "../policy/evidence/commercial-evidence.js";
import type { RuntimeContext } from "../runtime/runtime-context.js";
import type { TenantToolDefinition } from "./tenant-tool-store.js";

const evidenceMappingSchema = z.object({
  claim: commercialClaimSchema,
  status: z.enum(["authoritative", "approved", "pending", "unavailable"]).default("authoritative"),
  amountField: z.string().min(1).optional(),
  currencyField: z.string().min(1).optional(),
  textField: z.string().min(1).optional(),
  validUntilField: z.string().min(1).optional(),
  sourceIdField: z.string().min(1).optional(),
  productIdInputField: z.string().min(1).optional(),
  skuIdInputField: z.string().min(1).optional(),
  subjectKeyInputField: z.string().min(1)
}).strict();

type EvidenceMapping = z.infer<typeof evidenceMappingSchema>;

type HttpToolRuntimeConfig = {
  type: "http";
  endpoint: string;
  method: string;
  headers: Record<string, string>;
  timeoutMs: number;
  bodyMapping?: Record<string, unknown> | undefined;
  replyField?: string | undefined;
  evidenceMapping?: EvidenceMapping | undefined;
};

export type TenantHttpToolRuntimeValidation =
  | { valid: true }
  | { valid: false; code: string; message: string };

export async function executeHttpTenantTool(
  tool: TenantToolDefinition,
  input: Record<string, unknown>,
  context: RuntimeContext
): Promise<Record<string, unknown>> {
  const config = parseRuntimeConfig(tool);
  const cleanInput = omitNullish(input);
  validateInput(tool, cleanInput);

  const method = config.method.toUpperCase();
  const body = config.bodyMapping === undefined ? cleanInput : renderMapping(config.bodyMapping, cleanInput, context);
  const url = buildUrl(config.endpoint, context.session.tenantId, method === "GET" ? body : undefined);
  const init: RequestInit = {
    method,
    headers: config.headers,
    signal: AbortSignal.timeout(config.timeoutMs),
  };

  if (method !== "GET") {
    init.body = JSON.stringify(omitNullish(body));
  }

  try {
    const response = await fetch(url, init);
    const responseBody = await readResponseBody(response);

    if (!response.ok) {
      return failureResult("http_tool_http_error", "工具服务暂时不可用，稍后我让同事帮您确认。", {
        status: response.status,
        body: responseBody,
      });
    }

    const result = normalizeSuccessResult(responseBody, config.replyField);
    const evidence = createTenantToolEvidence(tool, input, result, config.evidenceMapping, context);

    if (evidence !== undefined) {
      context.temp.commercialEvidence.push(evidence);
      result.evidence = [evidence];
    }

    return result;
  } catch (error) {
    return failureResult("http_tool_request_failed", "工具服务暂时请求失败，稍后我让同事帮您确认。", {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export function validateHttpTenantToolRuntimeConfig(tool: TenantToolDefinition): TenantHttpToolRuntimeValidation {
  const runtime = toRecord(tool.inputSchema.runtime);

  if (runtime.type !== "http") {
    return invalid("tenant_tool_not_http", `租户工具不是 HTTP 运行时：${tool.name}`);
  }

  const endpoint = typeof runtime.endpoint === "string" ? runtime.endpoint : "";

  if (endpoint.length === 0) {
    return invalid("tenant_http_endpoint_missing", `租户 HTTP 工具缺少 endpoint：${tool.name}`);
  }

  try {
    const url = new URL(endpoint.replaceAll("{tenantId}", encodeURIComponent(tool.tenantId)));

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return invalid("tenant_http_endpoint_invalid_protocol", `租户 HTTP 工具 endpoint 协议无效：${tool.name}`);
    }

    if (url.hostname.length === 0) {
      return invalid("tenant_http_endpoint_missing_host", `租户 HTTP 工具 endpoint 缺少 host：${tool.name}`);
    }
  } catch {
    return invalid("tenant_http_endpoint_invalid", `租户 HTTP 工具 endpoint 无效：${tool.name}`);
  }

  return { valid: true };
}

function parseRuntimeConfig(tool: TenantToolDefinition): HttpToolRuntimeConfig {
  const runtime = toRecord(tool.inputSchema.runtime);
  if (runtime.type !== "http") {
    throw new Error(`Tenant tool is not an HTTP tool: ${tool.name}`);
  }

  const endpoint = typeof runtime.endpoint === "string" ? runtime.endpoint : "";
  if (endpoint.length === 0) {
    throw new Error(`Tenant HTTP tool endpoint is missing: ${tool.name}`);
  }

  return {
    type: "http",
    endpoint,
    method: typeof runtime.method === "string" ? runtime.method : "POST",
    headers: normalizeHeaders(toRecord(runtime.headers)),
    timeoutMs: typeof runtime.timeoutMs === "number" && runtime.timeoutMs > 0 ? runtime.timeoutMs : 5_000,
    bodyMapping: isRecord(runtime.bodyMapping) ? runtime.bodyMapping : undefined,
    replyField: typeof runtime.replyField === "string" ? runtime.replyField : undefined,
    evidenceMapping: runtime.evidenceMapping === undefined
      ? undefined
      : evidenceMappingSchema.parse(runtime.evidenceMapping)
  };
}

function invalid(code: string, message: string): TenantHttpToolRuntimeValidation {
  return { valid: false, code, message };
}

function validateInput(tool: TenantToolDefinition, input: Record<string, unknown>): void {
  const required = Array.isArray(tool.inputSchema.required) ? tool.inputSchema.required : [];

  for (const field of required) {
    if (typeof field !== "string") continue;
    if (input[field] === undefined || input[field] === null || input[field] === "") {
      throw new Error(`Missing required tenant tool input: ${field}`);
    }
  }
}

function normalizeHeaders(headers: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string" && value.length > 0) {
      result[key] = value;
    }
  }

  if (!Object.keys(result).some((key) => key.toLowerCase() === "content-type")) {
    result["content-type"] = "application/json";
  }

  return result;
}

function buildUrl(endpoint: string, tenantId: string, query?: Record<string, unknown>): string {
  const url = new URL(endpoint.replaceAll("{tenantId}", encodeURIComponent(tenantId)));

  if (query !== undefined) {
    for (const [key, value] of Object.entries(omitNullish(query))) {
      url.searchParams.set(key, String(value));
    }
  }

  return url.toString();
}

function renderMapping(
  mapping: Record<string, unknown>,
  input: Record<string, unknown>,
  context: RuntimeContext
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(mapping)) {
    result[key] = renderValue(value, input, context);
  }

  return omitNullish(result);
}

function renderValue(value: unknown, input: Record<string, unknown>, context: RuntimeContext): unknown {
  if (typeof value !== "string") return value;
  if (value.startsWith("$input.")) return getByPath(input, value.slice("$input.".length));
  if (value.startsWith("$slots.")) return getByPath(context.session.slots, value.slice("$slots.".length));
  if (value === "$tenantId") return context.session.tenantId;
  if (value === "$userId") return context.session.userId;
  if (value === "$message") return context.message.message;
  return value;
}

function getByPath(source: Record<string, unknown>, path: string): unknown {
  let current: unknown = source;

  for (const part of path.split(".")) {
    if (!isRecord(current)) return undefined;
    current = current[part];
  }

  return current;
}

async function readResponseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length === 0) return {};

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { reply: text };
  }
}

function normalizeSuccessResult(body: unknown, replyField: string | undefined): Record<string, unknown> {
  const result = toRecord(body);
  const explicitReply = typeof result.reply === "string" ? result.reply : undefined;

  if (replyField === undefined || explicitReply !== undefined) {
    return explicitReply === undefined ? { success: true, ...result } : { success: true, ...result, reply: explicitReply };
  }

  const mappedReply = getByPath(result, replyField);
  return typeof mappedReply === "string"
    ? { success: true, ...result, reply: mappedReply, legacyToolReplySource: "tenant_http_replyField" }
    : { success: true, ...result };
}

function createTenantToolEvidence(
  tool: TenantToolDefinition,
  input: Record<string, unknown>,
  result: Record<string, unknown>,
  mapping: EvidenceMapping | undefined,
  context: RuntimeContext
): CommercialEvidence | undefined {
  if (mapping === undefined) return undefined;

  const subjectKey = requiredString(getByPath(input, mapping.subjectKeyInputField));
  if (subjectKey === undefined) return undefined;

  const amount = optionalString(mapping.amountField === undefined ? undefined : getByPath(result, mapping.amountField));
  const currency = optionalString(mapping.currencyField === undefined ? undefined : getByPath(result, mapping.currencyField));
  const text = optionalString(mapping.textField === undefined ? undefined : getByPath(result, mapping.textField));
  const validUntil = optionalString(mapping.validUntilField === undefined ? undefined : getByPath(result, mapping.validUntilField));
  const sourceId = optionalString(mapping.sourceIdField === undefined ? undefined : getByPath(result, mapping.sourceIdField))
    ?? `tenant-tool:${tool.name}`;
  const productId = optionalString(mapping.productIdInputField === undefined ? undefined : getByPath(input, mapping.productIdInputField));
  const skuId = optionalString(mapping.skuIdInputField === undefined ? undefined : getByPath(input, mapping.skuIdInputField));
  const value = { amount, currency, text };

  return commercialEvidenceSchema.parse({
    id: `${sourceId}:${context.session.id}:${Date.now()}`,
    claim: mapping.claim,
    subject: {
      tenantId: context.session.tenantId,
      subjectKey,
      productId,
      skuId
    },
    classification: "tenant_tool_result",
    status: mapping.status,
    value: Object.values(value).some((item) => item !== undefined) ? value : undefined,
    source: {
      sourceId,
      toolName: tool.name
    },
    observedAt: new Date().toISOString(),
    validUntil,
    constraints: []
  });
}

function requiredString(value: unknown): string | undefined {
  return optionalString(value);
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const result = String(value).trim();
  return result.length > 0 ? result : undefined;
}

function failureResult(error: string, reply: string, details: Record<string, unknown>): Record<string, unknown> {
  return { success: false, error, reply, ...details };
}

function omitNullish(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null));
}

function toRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
