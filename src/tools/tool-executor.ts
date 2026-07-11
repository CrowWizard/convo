import type { RuntimeContext } from "../runtime/runtime-context.js";
import { executeHttpTenantTool } from "./http-tenant-tool.js";
import type { TenantToolStore } from "./tenant-tool-store.js";
import { ToolRegistry } from "./tool-registry.js";

export type ToolOutputMapping = {
  toolName: string;
  fieldToSlot: Record<string, string>;
};

export class ToolExecutor {
  private readonly outputMappings = new Map<string, Record<string, string>>();

  public constructor(
    private readonly registry: ToolRegistry,
    mappings: ToolOutputMapping[] = [],
    private readonly tenantTools?: TenantToolStore | undefined
  ) {
    for (const mapping of mappings) {
      this.outputMappings.set(mapping.toolName, mapping.fieldToSlot);
    }
  }

  public async execute(toolName: string, input: Record<string, unknown>, context: RuntimeContext): Promise<unknown> {
    const tool = this.registry.get(toolName);

    if (tool === undefined) {
      return this.executeTenantTool(toolName, input, context);
    }

    const parsed = tool.schema.parse(this.omitNullish(input));
    const result = await tool.execute(parsed, context);

    return result;
  }

  public getOutputMapping(toolName: string): Record<string, string> | undefined {
    return this.outputMappings.get(toolName);
  }

  public hasRegisteredTool(toolName: string): boolean {
    return this.registry.get(toolName) !== undefined;
  }

  public async getActiveTenantTool(tenantId: string, toolName: string): Promise<Awaited<ReturnType<TenantToolStore["getActiveTool"]>>> {
    return this.tenantTools?.getActiveTool(tenantId, toolName);
  }

  private omitNullish(input: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null));
  }

  private async executeTenantTool(
    toolName: string,
    input: Record<string, unknown>,
    context: RuntimeContext
  ): Promise<unknown> {
    const tool = await this.getActiveTenantTool(context.session.tenantId, toolName);

    if (tool === undefined) {
      throw new Error(`Unknown tool: ${toolName}`);
    }

    const result = await executeHttpTenantTool(tool, this.omitNullish(input), context);

    return result;
  }
}
