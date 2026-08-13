import { z } from "zod";
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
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

type AddressResolver = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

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
    redirect: "error"
  };

  if (method !== "GET") {
    init.body = JSON.stringify(omitNullish(body));
  }

  try {
    await assertSafeTenantHttpUrl(new URL(url));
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

    const staticValidation = validateStaticEndpoint(url);
    if (staticValidation !== undefined) return staticValidation;
  } catch {
    return invalid("tenant_http_endpoint_invalid", `租户 HTTP 工具 endpoint 无效：${tool.name}`);
  }

  return { valid: true };
}

export async function assertSafeTenantHttpEndpoint(
  endpoint: string,
  resolver: AddressResolver = resolveAddresses
): Promise<void> {
  await assertSafeTenantHttpUrl(new URL(endpoint), resolver);
}

async function assertSafeTenantHttpUrl(url: URL, resolver: AddressResolver = resolveAddresses): Promise<void> {
  const staticValidation = validateStaticEndpoint(url);
  if (staticValidation !== undefined) {
    throw new Error(staticValidation.valid ? "tenant_http_endpoint_invalid" : staticValidation.code);
  }
  if (isIP(stripIpv6Brackets(url.hostname)) !== 0) return;

  const addresses = await resolver(url.hostname);
  if (addresses.length === 0) throw new Error("tenant_http_endpoint_dns_empty");
  if (addresses.some(({ address }) => isForbiddenIpAddress(address))) {
    throw new Error("tenant_http_endpoint_forbidden_address");
  }
  const publicCount = addresses.filter(({ address }) => isPublicIpAddress(address)).length;
  if (publicCount > 0 && publicCount < addresses.length) {
    throw new Error("tenant_http_endpoint_mixed_dns");
  }
  if (publicCount > 0 && url.protocol === "http:") {
    throw new Error("tenant_http_public_http_forbidden");
  }
}

async function resolveAddresses(hostname: string): Promise<Array<{ address: string; family: number }>> {
  return lookup(hostname, { all: true, verbatim: true });
}

function validateStaticEndpoint(url: URL): TenantHttpToolRuntimeValidation | undefined {
  if (url.username.length > 0 || url.password.length > 0) {
    return invalid("tenant_http_endpoint_credentials_forbidden", "租户 HTTP 工具 endpoint 不允许包含 URL 凭据。");
  }
  const hostname = stripIpv6Brackets(url.hostname).toLowerCase().replace(/\.$/, "");
  if (isInternalHostname(hostname)) {
    return invalid("tenant_http_endpoint_forbidden_host", "租户 HTTP 工具 endpoint 使用了禁止访问的基础设施 host。");
  }
  if (isIP(hostname) !== 0 && isForbiddenIpAddress(hostname)) {
    return invalid("tenant_http_endpoint_forbidden_address", "租户 HTTP 工具 endpoint 使用了禁止访问的保留地址。");
  }
  if (isIP(hostname) !== 0 && isPublicIpAddress(hostname) && url.protocol === "http:") {
    return invalid("tenant_http_public_http_forbidden", "公网租户 HTTP Tool 必须使用 HTTPS。");
  }
  return undefined;
}

function isInternalHostname(hostname: string): boolean {
  return ["metadata.google.internal", "metadata", "metadata.google.internal."].includes(hostname);
}

function isPublicIpAddress(address: string): boolean {
  const normalized = stripIpv6Brackets(address).toLowerCase();
  const version = isIP(normalized);
  if (version === 4) return isPublicIpv4(normalized);
  if (version === 6) return isPublicIpv6(normalized);
  return false;
}

function isForbiddenIpAddress(address: string): boolean {
  const normalized = stripIpv6Brackets(address).toLowerCase();
  const version = isIP(normalized);
  if (version === 4) {
    const octets = normalized.split(".").map(Number);
    const [a = 0, b = 0, c = 0] = octets;
    if (a === 0 || a >= 224) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    return false;
  }
  if (version === 6) {
    if (normalized === "::") return true;
    if (normalized.startsWith("::ffff:")) return isForbiddenIpAddress(normalized.slice("::ffff:".length));
    const first = Number.parseInt(normalized.split(":")[0] || "0", 16);
    if ((first & 0xff00) === 0xff00) return true;
    if ((first & 0xffc0) === 0xfe80) return true;
    return normalized.startsWith("2001:db8:");
  }
  return true;
}

function isPublicIpv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return false;
  const [a = 0, b = 0, c = 0] = octets;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && c <= 2) return false;
  if (a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function isPublicIpv6(address: string): boolean {
  if (address === "::" || address === "::1") return false;
  if (address.startsWith("::ffff:")) {
    const mapped = address.slice("::ffff:".length);
    return isIP(mapped) === 4 && isPublicIpv4(mapped);
  }
  const first = Number.parseInt(address.split(":")[0] || "0", 16);
  if ((first & 0xfe00) === 0xfc00) return false;
  if ((first & 0xffc0) === 0xfe80) return false;
  if ((first & 0xff00) === 0xff00) return false;
  if (address.startsWith("2001:db8:")) return false;
  return true;
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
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
