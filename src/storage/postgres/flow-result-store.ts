import type { AppDatabase } from "../../db/drizzle.js";
import { flowResults } from "../../db/schema/index.js";

export type FlowResultRecord = {
  tenantId: string;
  conversationId: string;
  userId: string;
  flowName: string;
  intent: string;
  slots: Record<string, unknown>;
  status: string;
  metadata: Record<string, unknown>;
};

export interface FlowResultStore {
  save(record: FlowResultRecord): Promise<void>;
}

export class PostgresFlowResultStore implements FlowResultStore {
  public constructor(private readonly db: AppDatabase) {}

  public async save(record: FlowResultRecord): Promise<void> {
    await this.db.insert(flowResults).values({
      tenantId: record.tenantId,
      conversationId: record.conversationId,
      userId: record.userId,
      flowName: record.flowName,
      intent: record.intent,
      slots: sanitizeSlots(record.slots),
      status: record.status,
      metadata: record.metadata
    });
  }
}

function sanitizeSlots(slots: Record<string, unknown>): Record<string, unknown> {
  const sensitive = new Set(["service_address", "contact_info", "email", "phone", "orderId"]);
  return Object.fromEntries(Object.entries(slots).map(([key, value]) => [key, sensitive.has(key) ? "已记录的信息" : value]));
}

export class InMemoryFlowResultStore implements FlowResultStore {
  public readonly records: FlowResultRecord[] = [];

  public async save(record: FlowResultRecord): Promise<void> {
    this.records.push({ ...record, slots: sanitizeSlots(record.slots) });
  }
}
