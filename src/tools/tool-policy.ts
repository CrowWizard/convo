import type { RuntimeContext } from "../runtime/runtime-context.js";
import { validateHttpTenantToolRuntimeConfig } from "./http-tenant-tool.js";
import { ToolExecutor } from "./tool-executor.js";

export type ToolPermissionDecision =
  | { allowed: true; reason: "registered_tool" | "tenant_tool" }
  | { allowed: false; reason: "unknown_tool" | "invalid_tenant_http_config" | "tool_policy_error"; code: string; message: string };

type ToolDeniedReason = Extract<ToolPermissionDecision, { allowed: false }>["reason"];

export interface ToolPolicy {
  canExecute(toolName: string, input: Record<string, unknown>, context: RuntimeContext): Promise<ToolPermissionDecision>;
}

export class DefaultToolPolicy implements ToolPolicy {
  public constructor(private readonly tools: ToolExecutor) {}

  public async canExecute(
    toolName: string,
    _input: Record<string, unknown>,
    context: RuntimeContext
  ): Promise<ToolPermissionDecision> {
    if (toolName.trim().length === 0) {
      return deny("unknown_tool", "unknown_tool", "工具名称为空，已拒绝执行。");
    }

    if (this.tools.hasRegisteredTool(toolName)) {
      return { allowed: true, reason: "registered_tool" };
    }

    const tenantTool = await this.tools.getActiveTenantTool(context.session.tenantId, toolName);

    if (tenantTool === undefined) {
      return deny("unknown_tool", "unknown_tool", "工具未注册或未在当前租户启用。");
    }

    const validation = validateHttpTenantToolRuntimeConfig(tenantTool);

    if (!validation.valid) {
      return deny("invalid_tenant_http_config", validation.code, validation.message);
    }

    return { allowed: true, reason: "tenant_tool" };
  }
}

function deny(reason: ToolDeniedReason, code: string, message: string): ToolPermissionDecision {
  return { allowed: false, reason, code, message };
}
