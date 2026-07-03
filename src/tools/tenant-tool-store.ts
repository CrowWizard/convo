import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/drizzle.js";
import { tenantToolDefinitions } from "../db/schema/index.js";

export type TenantToolDefinition = {
  tenantId: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export interface TenantToolStore {
  getActiveTool(tenantId: string, name: string): Promise<TenantToolDefinition | undefined>;
}

export class PostgresTenantToolStore implements TenantToolStore {
  public constructor(private readonly db: AppDatabase) {}

  public async getActiveTool(tenantId: string, name: string): Promise<TenantToolDefinition | undefined> {
    const rows = await this.db.select().from(tenantToolDefinitions).where(and(
      eq(tenantToolDefinitions.tenantId, tenantId),
      eq(tenantToolDefinitions.name, name),
      eq(tenantToolDefinitions.status, "active")
    )).limit(1);

    const tool = rows[0];
    if (tool === undefined) return undefined;

    return {
      tenantId: tool.tenantId,
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    };
  }
}
