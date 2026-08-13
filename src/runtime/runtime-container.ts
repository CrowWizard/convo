import { DefaultAgentRuntime } from "../agent/default-agent-runtime.js";
import { OpenAIResponsesCustomerChatProvider } from "../agent/customer-chat-provider.js";
import { InMemoryProductCatalog } from "../catalog/in-memory-product-catalog.js";
import type { ProductCatalog } from "../catalog/product-catalog.js";
import { PostgresProductCatalog } from "../catalog/postgres-product-catalog.js";
import { createDatabase } from "../db/drizzle.js";
import { FsmEngine } from "../fsm/fsm-engine.js";
import { FlowRegistry } from "../flow/flow-registry.js";
import { InMemoryKnowledgeProvider } from "../knowledge/in-memory-knowledge-provider.js";
import { loadSkillsFromDirectory } from "../policy/skills/skill-loader.js";
import { SkillRegistry } from "../policy/skills/skill-registry.js";
import { SkillRuntime } from "../policy/skills/skill-runtime.js";
import { RegexExtractor } from "../slot/regex-extractor.js";
import { SlotManager } from "../slot/slot-manager.js";
import { FlowStackManager } from "../stack/flow-stack-manager.js";
import { PostgresConversationEventStore } from "../storage/postgres/conversation-event-store.js";
import { PostgresFlowResultStore } from "../storage/postgres/flow-result-store.js";
import { PostgresUserStore } from "../storage/postgres/user-store.js";
import { createRedisClient } from "../storage/redis/redis-client.js";
import { RedisSessionStore } from "../storage/redis/session-store.js";
import { createBuiltInTools } from "../tools/built-in-tools.js";
import { createProductTools } from "../tools/product-tools.js";
import { PostgresTenantToolStore } from "../tools/tenant-tool-store.js";
import { DefaultToolPolicy } from "../tools/tool-policy.js";
import { ToolExecutor, type ToolOutputMapping } from "../tools/tool-executor.js";
import { ToolRegistry } from "../tools/tool-registry.js";
import type { AppEnv } from "../config/env.js";
import { loadEnv } from "../config/env.js";
import { CachedTenantConfigStore, PostgresTenantConfigStore } from "../tenant/tenant-config-store.js";
import { StoreBackedTenantRuntimeConfigResolver } from "./tenant-runtime-config.js";
import { RuntimeService } from "./runtime.service.js";
import { RedisRuntimeSessionLock } from "./session-lock.js";
import { OpenAIReferenceCandidateSelector } from "../reference/reference-candidate-selector.js";

export async function createRuntimeContainer(env: AppEnv = loadEnv()): Promise<RuntimeService> {
  const skills = new SkillRuntime(new SkillRegistry(await loadSkillsFromDirectory(env.CONVERSATION_SKILL_DIRECTORY)));
  const flows = new FlowRegistry();
  const db = createDatabase(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL);
  const toolRegistry = new ToolRegistry();
  const catalog = createProductCatalog(env, db.db);
  const tenantStore = new CachedTenantConfigStore(new PostgresTenantConfigStore(db.db));
  const tenantRuntime = new StoreBackedTenantRuntimeConfigResolver(tenantStore, {
    intentoModel: env.INTENTO_MODEL,
    intentoBaseUrl: env.INTENTO_BASE_URL,
    intentoApiKey: env.INTENTO_API_KEY,
    defaultAgentName: env.CUSTOMER_CHAT_AGENT_NAME
  });

  for (const tool of createBuiltInTools()) {
    toolRegistry.register(tool);
  }

  for (const tool of createProductTools(catalog)) {
    toolRegistry.register(tool);
  }

  const outputMappings = createToolOutputMappings();
  const knowledge = new InMemoryKnowledgeProvider();
  const slots = new SlotManager([new RegexExtractor()]);
  const customerChat = createCustomerChatProvider(env);
  const agent = new DefaultAgentRuntime(tenantRuntime, slots, customerChat, skills);
  const tools = new ToolExecutor(toolRegistry, outputMappings, new PostgresTenantToolStore(db.db));

  return new RuntimeService({
    sessions: new RedisSessionStore(redis),
    users: new PostgresUserStore(db.db),
    events: new PostgresConversationEventStore(db.db),
    flowResults: new PostgresFlowResultStore(db.db),
    flows,
    fsm: new FsmEngine(),
    stack: new FlowStackManager(),
    slots,
    knowledge,
    tools,
    toolPolicy: new DefaultToolPolicy(tools),
    agent,
    tenantRuntime,
    sessionLock: new RedisRuntimeSessionLock(env.REDIS_URL),
    ...(customerChat === undefined ? {} : {
      referenceCandidateSelector: new OpenAIReferenceCandidateSelector({
        model: env.CUSTOMER_CHAT_MODEL!,
        timeoutMs: env.CUSTOMER_CHAT_TIMEOUT_MS,
        ...(env.CUSTOMER_CHAT_API_KEY === undefined ? {} : { apiKey: env.CUSTOMER_CHAT_API_KEY }),
        ...(env.CUSTOMER_CHAT_BASE_URL === undefined ? {} : { baseURL: env.CUSTOMER_CHAT_BASE_URL })
      })
    })
  });
}

function createProductCatalog(env: AppEnv, db: import("../db/drizzle.js").AppDatabase): ProductCatalog {
  if (env.PRODUCT_CATALOG_DRIVER === "postgres") {
    return new PostgresProductCatalog(db);
  }

  return new InMemoryProductCatalog();
}

function createToolOutputMappings(): ToolOutputMapping[] {
  return [
    {
      toolName: "searchProducts",
      fieldToSlot: {
        matchType: "match_type",
        subjectKey: "product_id",
        results: "matched_products",
      },
    },
    {
      toolName: "listActiveProducts",
      fieldToSlot: { results: "matched_products" }
    },
  ];
}

function createCustomerChatProvider(env: AppEnv): OpenAIResponsesCustomerChatProvider | undefined {
  if (!env.CUSTOMER_CHAT_MODEL || !env.CUSTOMER_CHAT_API_KEY) {
    console.log("[CustomerChat] 未完整配置，使用售前客服固定兜底话术");
    return undefined;
  }

  const config: ConstructorParameters<typeof OpenAIResponsesCustomerChatProvider>[0] = {
    model: env.CUSTOMER_CHAT_MODEL,
    apiKey: env.CUSTOMER_CHAT_API_KEY,
    timeoutMs: env.CUSTOMER_CHAT_TIMEOUT_MS,
    agentName: env.CUSTOMER_CHAT_AGENT_NAME
  };

  if (env.CUSTOMER_CHAT_BASE_URL !== undefined && env.CUSTOMER_CHAT_BASE_URL.length > 0) {
    config.baseURL = env.CUSTOMER_CHAT_BASE_URL;
  }

  return new OpenAIResponsesCustomerChatProvider(config);
}
