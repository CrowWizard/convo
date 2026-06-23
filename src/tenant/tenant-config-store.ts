import { and, desc, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/drizzle.js";
import {
  tenantAgents,
  tenantChannelConfigs,
  tenantFlowVersions,
  tenantIntentVersions,
  tenants
} from "../db/schema/index.js";
import { flowDefinitionSchema, type FlowDefinition } from "../flow/flow-types.js";
import { IntentDefinitionSchema, type IntentDefinition } from "../intent/intento-types.js";

export type ActiveTenantConfig = {
  id: string;
  name: string;
  status: string;
  settings: Record<string, unknown>;
};

export type TenantAgentConfig = {
  tenantId: string;
  agentId: string;
  displayName: string;
  personaPrompt: string;
  isDefault: boolean;
  status: string;
  settings: Record<string, unknown>;
};

export type PublishedFlowConfig = {
  tenantId: string;
  flowName: string;
  version: number;
  definition: FlowDefinition;
  publishedAt: Date | null;
};

export type PublishedIntentConfig = {
  tenantId: string;
  version: number;
  projectDescription: string;
  intents: IntentDefinition[];
  publishedAt: Date | null;
};

export type TenantChannelConfig = {
  tenantId: string;
  channel: string;
  externalTenantId: string | null;
  inboxId: string | null;
  config: Record<string, unknown>;
  status: string;
};

export interface TenantConfigStore {
  getActiveTenant(tenantId: string): Promise<ActiveTenantConfig | undefined>;
  getPublishedFlows(tenantId: string): Promise<PublishedFlowConfig[]>;
  getPublishedFlow(tenantId: string, flowName: string, version: number): Promise<PublishedFlowConfig | undefined>;
  getPublishedIntents(tenantId: string): Promise<PublishedIntentConfig | undefined>;
  getDefaultAgent(tenantId: string): Promise<TenantAgentConfig | undefined>;
  getChannelConfig(input: ChannelConfigLookup): Promise<TenantChannelConfig | undefined>;
}

export type ChannelConfigLookup = {
  tenantId?: string | undefined;
  channel: string;
  externalTenantId?: string | undefined;
  inboxId?: string | undefined;
};

export class PostgresTenantConfigStore implements TenantConfigStore {
  public constructor(private readonly db: AppDatabase) {}

  public async getActiveTenant(tenantId: string): Promise<ActiveTenantConfig | undefined> {
    const rows = await this.db
      .select()
      .from(tenants)
      .where(and(eq(tenants.id, tenantId), eq(tenants.status, "active")))
      .limit(1);

    const row = rows[0];
    return row === undefined ? undefined : {
      id: row.id,
      name: row.name,
      status: row.status,
      settings: row.settings
    };
  }

  public async getPublishedFlows(tenantId: string): Promise<PublishedFlowConfig[]> {
    const rows = await this.db
      .select()
      .from(tenantFlowVersions)
      .where(and(eq(tenantFlowVersions.tenantId, tenantId), eq(tenantFlowVersions.status, "published")))
      .orderBy(desc(tenantFlowVersions.version));
    const latestByFlowName = new Map<string, PublishedFlowConfig>();

    for (const row of rows) {
      if (!latestByFlowName.has(row.flowName)) {
        latestByFlowName.set(row.flowName, mapPublishedFlow(row));
      }
    }

    return [...latestByFlowName.values()];
  }

  public async getPublishedFlow(
    tenantId: string,
    flowName: string,
    version: number
  ): Promise<PublishedFlowConfig | undefined> {
    const rows = await this.db
      .select()
      .from(tenantFlowVersions)
      .where(and(
        eq(tenantFlowVersions.tenantId, tenantId),
        eq(tenantFlowVersions.flowName, flowName),
        eq(tenantFlowVersions.version, version),
        eq(tenantFlowVersions.status, "published")
      ))
      .limit(1);

    const row = rows[0];
    return row === undefined ? undefined : mapPublishedFlow(row);
  }

  public async getPublishedIntents(tenantId: string): Promise<PublishedIntentConfig | undefined> {
    const rows = await this.db
      .select()
      .from(tenantIntentVersions)
      .where(and(eq(tenantIntentVersions.tenantId, tenantId), eq(tenantIntentVersions.status, "published")))
      .orderBy(desc(tenantIntentVersions.version))
      .limit(1);

    const row = rows[0];
    return row === undefined ? undefined : mapPublishedIntents(row);
  }

  public async getDefaultAgent(tenantId: string): Promise<TenantAgentConfig | undefined> {
    const rows = await this.db
      .select()
      .from(tenantAgents)
      .where(and(
        eq(tenantAgents.tenantId, tenantId),
        eq(tenantAgents.isDefault, true),
        eq(tenantAgents.status, "active")
      ))
      .limit(1);

    const row = rows[0];
    return row === undefined ? undefined : mapTenantAgent(row);
  }

  public async getChannelConfig(input: ChannelConfigLookup): Promise<TenantChannelConfig | undefined> {
    const conditions = [
      eq(tenantChannelConfigs.channel, input.channel),
      eq(tenantChannelConfigs.status, "active")
    ];

    if (input.tenantId !== undefined) {
      conditions.push(eq(tenantChannelConfigs.tenantId, input.tenantId));
    }

    if (input.externalTenantId !== undefined) {
      conditions.push(eq(tenantChannelConfigs.externalTenantId, input.externalTenantId));
    }

    if (input.inboxId !== undefined) {
      conditions.push(eq(tenantChannelConfigs.inboxId, input.inboxId));
    }

    const rows = await this.db.select().from(tenantChannelConfigs).where(and(...conditions)).limit(1);
    const row = rows[0];
    return row === undefined ? undefined : mapTenantChannel(row);
  }
}

export class CachedTenantConfigStore implements TenantConfigStore {
  private readonly cache = new Map<string, { expiresAt: number; value: unknown }>();

  public constructor(
    private readonly inner: TenantConfigStore,
    private readonly ttlMs = 45_000
  ) {}

  public async getActiveTenant(tenantId: string): Promise<ActiveTenantConfig | undefined> {
    return this.cached(`tenant:${tenantId}`, () => this.inner.getActiveTenant(tenantId));
  }

  public async getPublishedFlows(tenantId: string): Promise<PublishedFlowConfig[]> {
    return this.cached(`flows:${tenantId}`, () => this.inner.getPublishedFlows(tenantId));
  }

  public async getPublishedFlow(
    tenantId: string,
    flowName: string,
    version: number
  ): Promise<PublishedFlowConfig | undefined> {
    return this.cached(`flow:${tenantId}:${flowName}:${version}`, () => this.inner.getPublishedFlow(tenantId, flowName, version));
  }

  public async getPublishedIntents(tenantId: string): Promise<PublishedIntentConfig | undefined> {
    return this.cached(`intents:${tenantId}`, () => this.inner.getPublishedIntents(tenantId));
  }

  public async getDefaultAgent(tenantId: string): Promise<TenantAgentConfig | undefined> {
    return this.cached(`agent:${tenantId}`, () => this.inner.getDefaultAgent(tenantId));
  }

  public async getChannelConfig(input: ChannelConfigLookup): Promise<TenantChannelConfig | undefined> {
    const key = `channel:${input.channel}:${input.tenantId ?? ""}:${input.externalTenantId ?? ""}:${input.inboxId ?? ""}`;
    return this.cached(key, () => this.inner.getChannelConfig(input));
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const existing = this.cache.get(key);

    if (existing !== undefined && existing.expiresAt > Date.now()) {
      return existing.value as T;
    }

    const value = await load();
    this.cache.set(key, { expiresAt: Date.now() + this.ttlMs, value });
    return value;
  }
}

export class InMemoryTenantConfigStore implements TenantConfigStore {
  public readonly tenants = new Map<string, ActiveTenantConfig>();
  public readonly agents = new Map<string, TenantAgentConfig>();
  public readonly flows: PublishedFlowConfig[] = [];
  public readonly intents = new Map<string, PublishedIntentConfig>();
  public readonly channels: TenantChannelConfig[] = [];

  public async getActiveTenant(tenantId: string): Promise<ActiveTenantConfig | undefined> {
    const tenant = this.tenants.get(tenantId);
    return tenant?.status === "active" ? tenant : undefined;
  }

  public async getPublishedFlows(tenantId: string): Promise<PublishedFlowConfig[]> {
    const latestByFlowName = new Map<string, PublishedFlowConfig>();
    const rows = this.flows
      .filter((flow) => flow.tenantId === tenantId)
      .sort((left, right) => right.version - left.version);

    for (const row of rows) {
      if (!latestByFlowName.has(row.flowName)) {
        latestByFlowName.set(row.flowName, row);
      }
    }

    return [...latestByFlowName.values()];
  }

  public async getPublishedFlow(
    tenantId: string,
    flowName: string,
    version: number
  ): Promise<PublishedFlowConfig | undefined> {
    return this.flows.find((flow) => flow.tenantId === tenantId && flow.flowName === flowName && flow.version === version);
  }

  public async getPublishedIntents(tenantId: string): Promise<PublishedIntentConfig | undefined> {
    return this.intents.get(tenantId);
  }

  public async getDefaultAgent(tenantId: string): Promise<TenantAgentConfig | undefined> {
    return this.agents.get(tenantId);
  }

  public async getChannelConfig(input: ChannelConfigLookup): Promise<TenantChannelConfig | undefined> {
    return this.channels.find((channel) => {
      if (channel.channel !== input.channel || channel.status !== "active") return false;
      if (input.tenantId !== undefined && channel.tenantId !== input.tenantId) return false;
      if (input.externalTenantId !== undefined && channel.externalTenantId !== input.externalTenantId) return false;
      if (input.inboxId !== undefined && channel.inboxId !== input.inboxId) return false;
      return true;
    });
  }
}

function mapPublishedFlow(row: typeof tenantFlowVersions.$inferSelect): PublishedFlowConfig {
  const definition = flowDefinitionSchema.parse(row.definition);

  if (definition.states[definition.initial_state] === undefined) {
    throw new Error(`Flow ${definition.name} initial state ${definition.initial_state} is not defined`);
  }

  return {
    tenantId: row.tenantId,
    flowName: row.flowName,
    version: row.version,
    definition,
    publishedAt: row.publishedAt
  };
}

function mapPublishedIntents(row: typeof tenantIntentVersions.$inferSelect): PublishedIntentConfig {
  return {
    tenantId: row.tenantId,
    version: row.version,
    projectDescription: row.projectDescription,
    intents: row.intents.map((intent) => IntentDefinitionSchema.parse(intent)),
    publishedAt: row.publishedAt
  };
}

function mapTenantAgent(row: typeof tenantAgents.$inferSelect): TenantAgentConfig {
  return {
    tenantId: row.tenantId,
    agentId: row.agentId,
    displayName: row.displayName,
    personaPrompt: row.personaPrompt,
    isDefault: row.isDefault,
    status: row.status,
    settings: row.settings
  };
}

function mapTenantChannel(row: typeof tenantChannelConfigs.$inferSelect): TenantChannelConfig {
  return {
    tenantId: row.tenantId,
    channel: row.channel,
    externalTenantId: row.externalTenantId,
    inboxId: row.inboxId,
    config: row.config,
    status: row.status
  };
}
