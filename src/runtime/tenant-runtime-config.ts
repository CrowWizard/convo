import { defaultSalesAgentName } from "../agent/customer-chat-provider.js";
import { FlowRegistry } from "../flow/flow-registry.js";
import type { FlowDefinition } from "../flow/flow-types.js";
import { IntentoAdapter } from "../intent/intento-adapter.js";
import type { IntentRecognitionAdapter } from "../intent/intent-recognition-adapter.js";
import type { IntentRecognitionResult } from "../intent/intent-recognition-adapter.js";
import { RuleBasedIntentRecognitionAdapter } from "../intent/rule-based-adapter.js";
import type { RuntimeContext } from "./runtime-context.js";
import type { ActiveTenantConfig, TenantConfigStore } from "../tenant/tenant-config-store.js";

export type TenantAgentRuntimeConfig = {
  flows: FlowRegistry;
  intents: IntentRecognitionAdapter;
  defaultAgentName: string;
  defaultAgentPersonaPrompt?: string | undefined;
  businessContext?: string | undefined;
};

export interface TenantRuntimeConfigResolver {
  getActiveTenant(tenantId: string): Promise<ActiveTenantConfig | undefined>;
  resolveAgentConfig(context: RuntimeContext): Promise<TenantAgentRuntimeConfig>;
  getFlowDefinition(tenantId: string, flowName: string, flowVersion?: number): Promise<FlowDefinition | undefined>;
  getPublishedFlowVersion(tenantId: string, flowName: string): Promise<number | undefined>;
}

export type StoreBackedTenantRuntimeConfigOptions = {
  intentoModel?: string | undefined;
  intentoBaseUrl?: string | undefined;
  intentoApiKey?: string | undefined;
  defaultAgentName?: string | undefined;
};

export class StoreBackedTenantRuntimeConfigResolver implements TenantRuntimeConfigResolver {
  public constructor(
    private readonly store: TenantConfigStore,
    private readonly options: StoreBackedTenantRuntimeConfigOptions = {}
  ) {}

  public getActiveTenant(tenantId: string): Promise<ActiveTenantConfig | undefined> {
    return this.store.getActiveTenant(tenantId);
  }

  public async resolveAgentConfig(context: RuntimeContext): Promise<TenantAgentRuntimeConfig> {
    const tenantId = context.session.tenantId;
    const [tenant, flows, intents, defaultAgent] = await Promise.all([
      this.store.getActiveTenant(tenantId),
      this.store.getPublishedFlows(tenantId),
      this.store.getPublishedIntents(tenantId),
      this.store.getDefaultAgent(tenantId)
    ]);

    const businessContext = businessContextFromSettings(tenant?.settings);
    const result: TenantAgentRuntimeConfig = {
      flows: new FlowRegistry(flows.map((flow) => flow.definition)),
      intents: this.createIntentAdapter(intents, businessContext, intentAdapterFromSettings(tenant?.settings)),
      defaultAgentName: defaultAgent?.displayName ?? this.options.defaultAgentName ?? defaultSalesAgentName
    };

    if (defaultAgent?.personaPrompt !== undefined && defaultAgent.personaPrompt.length > 0) {
      result.defaultAgentPersonaPrompt = defaultAgent.personaPrompt;
    }

    if (businessContext !== undefined) {
      result.businessContext = businessContext;
    }

    return result;
  }

  public async getFlowDefinition(
    tenantId: string,
    flowName: string,
    flowVersion?: number
  ): Promise<FlowDefinition | undefined> {
    if (flowVersion !== undefined) {
      return (await this.store.getPublishedFlow(tenantId, flowName, flowVersion))?.definition;
    }

    return (await this.store.getPublishedFlows(tenantId)).find((flow) => flow.flowName === flowName)?.definition;
  }

  public async getPublishedFlowVersion(tenantId: string, flowName: string): Promise<number | undefined> {
    return (await this.store.getPublishedFlows(tenantId)).find((flow) => flow.flowName === flowName)?.version;
  }

  public async recognizeIntent(tenantId: string, text: string): Promise<IntentRecognitionResult | undefined> {
    const [tenant, intents] = await Promise.all([
      this.store.getActiveTenant(tenantId),
      this.store.getPublishedIntents(tenantId)
    ]);
    if (tenant === undefined || intents === undefined || intents.intents.length === 0) return undefined;

    return this.createIntentAdapter(
      intents,
      businessContextFromSettings(tenant.settings),
      intentAdapterFromSettings(tenant.settings)
    ).recognize(text);
  }

  private createIntentAdapter(
    intents: Awaited<ReturnType<TenantConfigStore["getPublishedIntents"]>>,
    businessContext: string | undefined,
    adapterBinding: "rule" | "intento"
  ): IntentRecognitionAdapter {
    if (
      intents === undefined ||
      intents.intents.length === 0
    ) {
      return new RuleBasedIntentRecognitionAdapter();
    }

    if (
      adapterBinding === "rule" ||
      (businessContext === undefined || businessContext.length === 0) && intents.projectDescription.length === 0 ||
      this.options.intentoModel === undefined ||
      this.options.intentoApiKey === undefined
    ) {
      return new RuleBasedIntentRecognitionAdapter(intents.intents);
    }

    const config: ConstructorParameters<typeof IntentoAdapter>[0] = {
      projectDescription: businessContext ?? intents.projectDescription,
      intents: intents.intents,
      model: this.options.intentoModel,
      apiKey: this.options.intentoApiKey
    };

    if (this.options.intentoBaseUrl !== undefined) {
      config.baseURL = this.options.intentoBaseUrl;
    }

    return new IntentoAdapter(config);
  }
}

function businessContextFromSettings(settings: Record<string, unknown> | undefined): string | undefined {
  const value = settings?.businessContext;
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function intentAdapterFromSettings(settings: Record<string, unknown> | undefined): "rule" | "intento" {
  return settings?.adapterBinding === "rule" ? "rule" : "intento";
}

export class StaticTenantRuntimeConfigResolver implements TenantRuntimeConfigResolver {
  public constructor(
    private readonly flows: FlowRegistry,
    private readonly intents: IntentRecognitionAdapter,
    private readonly defaultAgentName = defaultSalesAgentName
  ) {}

  public async getActiveTenant(tenantId: string): Promise<ActiveTenantConfig | undefined> {
    return { id: tenantId, name: tenantId, status: "active", settings: {} };
  }

  public async resolveAgentConfig(_context: RuntimeContext): Promise<TenantAgentRuntimeConfig> {
    return {
      flows: this.flows,
      intents: this.intents,
      defaultAgentName: this.defaultAgentName
    };
  }

  public async getFlowDefinition(_tenantId: string, flowName: string): Promise<FlowDefinition | undefined> {
    return this.flows.getByName(flowName);
  }

  public async getPublishedFlowVersion(_tenantId: string, _flowName: string): Promise<number | undefined> {
    return undefined;
  }
}
