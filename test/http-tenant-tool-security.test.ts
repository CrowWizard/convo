import { describe, expect, it } from "vitest";
import {
  assertSafeTenantHttpEndpoint,
  validateHttpTenantToolRuntimeConfig
} from "../src/tools/http-tenant-tool.js";
import type { TenantToolDefinition } from "../src/tools/tenant-tool-store.js";

describe("Tenant HTTP tool SSRF policy", () => {
  it.each([
    "http://169.254.169.254/latest/meta-data",
    "http://metadata.google.internal/tool",
    "http://0.0.0.0/tool",
    "http://224.0.0.1/tool",
    "http://[ff02::1]/tool",
    "http://203.0.113.10/tool",
    "https://user:password@example.com/tool"
  ])("rejects unsafe configured endpoint %s", (endpoint) => {
    expect(validateHttpTenantToolRuntimeConfig(tool(endpoint))).toMatchObject({ valid: false });
  });

  it("accepts a syntactically valid public endpoint", () => {
    expect(validateHttpTenantToolRuntimeConfig(tool("https://api.example.com/tool"))).toEqual({ valid: true });
  });

  it("allows private HTTP workers and loopback endpoints", () => {
    expect(validateHttpTenantToolRuntimeConfig(tool("http://127.0.0.1:5087/tool"))).toEqual({ valid: true });
    expect(validateHttpTenantToolRuntimeConfig(tool("http://10.0.0.5/tool"))).toEqual({ valid: true });
    expect(validateHttpTenantToolRuntimeConfig(tool("http://[fc00::1]/tool"))).toEqual({ valid: true });
    expect(validateHttpTenantToolRuntimeConfig(tool("http://service.internal/tool"))).toEqual({ valid: true });
  });

  it("requires HTTPS for literal public IP endpoints", () => {
    expect(validateHttpTenantToolRuntimeConfig(tool("http://93.184.216.34/tool"))).toMatchObject({
      valid: false,
      code: "tenant_http_public_http_forbidden"
    });
  });

  it("rejects forbidden or mixed DNS answers", async () => {
    await expect(assertSafeTenantHttpEndpoint("https://api.example.com/tool", async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.5", family: 4 }
    ])).rejects.toThrow("tenant_http_endpoint_mixed_dns");

    await expect(assertSafeTenantHttpEndpoint("https://api.example.com/tool", async () => [
      { address: "fe80::1", family: 6 }
    ])).rejects.toThrow("tenant_http_endpoint_forbidden_address");
  });

  it("allows private DNS answers for an internal HTTPS worker", async () => {
    await expect(assertSafeTenantHttpEndpoint("https://worker.internal/tool", async () => [
      { address: "10.0.0.5", family: 4 },
      { address: "192.168.1.20", family: 4 }
    ])).resolves.toBeUndefined();
  });

  it("accepts only-public DNS answers", async () => {
    await expect(assertSafeTenantHttpEndpoint("https://api.example.com/tool", async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 }
    ])).resolves.toBeUndefined();
  });

});

function tool(endpoint: string): TenantToolDefinition {
  return {
    tenantId: "tenant-1",
    name: "testTool",
    description: "test",
    inputSchema: { runtime: { type: "http", endpoint } }
  };
}
