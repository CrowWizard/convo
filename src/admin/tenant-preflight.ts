import {and, desc, eq} from "drizzle-orm";
import type {AppDatabase} from "../db/drizzle.js";
import {tenantAgents, tenantFlowVersions, tenantIntentVersions, tenants} from "../db/schema/index.js";
import {flowDefinitionSchema, type FlowDefinition} from "../flow/flow-types.js";
import type {PlatformLlmHealthService} from "./platform-llm-health.js";
import {areToolSchemasValid, type ToolDryRunDefinition} from "./tool-dry-run.js";

export type TenantPreflightStep = {name: string; ok: boolean; detail: string; latencyMs: number};

export class TenantPreflightService {
  public constructor(
    private readonly db: AppDatabase,
    private readonly platformLlmHealth: PlatformLlmHealthService | undefined,
    private readonly listTools: (tenantId: string) => Promise<ToolDryRunDefinition[]>
  ) {}

  public async check(tenantId: string): Promise<{ok: boolean; steps: TenantPreflightStep[]; error?: string}> {
    const startedAt = Date.now();
    const [tenantRows, agents, flows, intents, tools] = await Promise.all([
      this.db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1),
      this.db.select().from(tenantAgents).where(and(
        eq(tenantAgents.tenantId, tenantId),
        eq(tenantAgents.isDefault, true),
        eq(tenantAgents.status, "active")
      )).limit(1),
      this.db.select().from(tenantFlowVersions).where(and(
        eq(tenantFlowVersions.tenantId, tenantId),
        eq(tenantFlowVersions.status, "published")
      )),
      this.db.select().from(tenantIntentVersions).where(and(
        eq(tenantIntentVersions.tenantId, tenantId),
        eq(tenantIntentVersions.status, "published")
      )).orderBy(desc(tenantIntentVersions.version)).limit(1),
      this.listTools(tenantId)
    ]);
    const tenant = tenantRows[0];
    if (tenant === undefined) throw new Error("租户不存在");
    const latestFlows = latestPublishedFlows(flows);
    const llmStatus = this.platformLlmHealth?.status();
    const elapsed = () => Date.now() - startedAt;
    const steps: TenantPreflightStep[] = [
      step("tenant", tenant.status === "active", `租户状态：${tenant.status}`, elapsed()),
      step("agent_identity", agents[0] !== undefined,
        agents[0] === undefined ? "未设置默认机器人身份" : `默认身份：${agents[0].displayName}`, elapsed()),
      step("published_flows", latestFlows.length > 0 && latestFlows.every((flow) => isValidFlow(flow.definition)),
        `最新已发布 Flow：${latestFlows.length}`, elapsed()),
      step("published_intents", intents[0] !== undefined && intents[0].intents.length > 0,
        `已发布 Intent：${intents[0]?.intents.length ?? 0}`, elapsed()),
      step("tool_schemas", areToolSchemasValid(tools), `有效 Tool：${tools.length}`, elapsed()),
      step("platform_intent_llm", llmStatus?.intent.configured === true,
        llmStatus?.intent.configured === true ? `模型：${llmStatus.intent.model}` : "平台 Intento LLM 未配置完整", elapsed()),
      step("platform_customer_chat_llm", llmStatus?.customerChat.configured === true,
        llmStatus?.customerChat.configured === true
          ? `模型：${llmStatus.customerChat.model}`
          : "平台 CustomerChat LLM 未配置完整", elapsed())
    ];
    const ok = steps.every((item) => item.ok);
    return {ok, steps, ...(ok ? {} : {error: "租户配置预检未通过"})};
  }
}

function step(name: string, ok: boolean, detail: string, latencyMs: number): TenantPreflightStep {
  return {name, ok, detail, latencyMs};
}

function isValidFlow(value: unknown): boolean {
  const parsed = flowDefinitionSchema.safeParse(value);
  return parsed.success && collectMissingFlowRefs(parsed.data).length === 0;
}

function latestPublishedFlows(flows: Array<typeof tenantFlowVersions.$inferSelect>) {
  const latest = new Map<string, typeof tenantFlowVersions.$inferSelect>();
  for (const flow of [...flows].sort((left, right) => right.version - left.version)) {
    if (!latest.has(flow.flowName)) latest.set(flow.flowName, flow);
  }
  return [...latest.values()];
}

function collectMissingFlowRefs(definition: FlowDefinition): string[] {
  const states = new Set(Object.keys(definition.states));
  const missing: string[] = [];
  if (!states.has(definition.initial_state)) missing.push("initial_state");
  for (const [stateName, state] of Object.entries(definition.states)) {
    if (state.next !== undefined && !states.has(state.next)) missing.push(`states.${stateName}.next`);
    if (state.transitions) {
      for (const [eventName, target] of Object.entries(state.transitions)) {
        if (!states.has(target)) missing.push(`states.${stateName}.transitions.${eventName}`);
      }
    }
  }
  return missing;
}
