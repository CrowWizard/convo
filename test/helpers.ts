import { DefaultAgentRuntime } from "../src/agent/default-agent-runtime.js";
import { FsmEngine } from "../src/fsm/fsm-engine.js";
import { loadFlowsFromDirectory } from "../src/flow/flow-loader.js";
import { FlowRegistry } from "../src/flow/flow-registry.js";
import { InMemoryKnowledgeProvider } from "../src/knowledge/in-memory-knowledge-provider.js";
import { RuleBasedIntentRecognitionAdapter } from "../src/intent/rule-based-adapter.js";
import { RuntimeService } from "../src/runtime/runtime.service.js";
import { SlotManager } from "../src/slot/slot-manager.js";
import { FlowStackManager } from "../src/stack/flow-stack-manager.js";
import { InMemoryProductCatalog } from "../src/catalog/in-memory-product-catalog.js";
import { InMemoryConversationEventStore } from "../src/storage/postgres/conversation-event-store.js";
import { InMemoryFlowResultStore } from "../src/storage/postgres/flow-result-store.js";
import { InMemoryUserStore } from "../src/storage/postgres/user-store.js";
import { InMemorySessionStore } from "../src/storage/redis/session-store.js";
import { createBuiltInTools } from "../src/tools/built-in-tools.js";
import { createProductTools } from "../src/tools/product-tools.js";
import { ToolExecutor } from "../src/tools/tool-executor.js";
import { ToolRegistry } from "../src/tools/tool-registry.js";
import type { IncomingMessage } from "../src/types/message.js";
import type { ProductCatalog } from "../src/catalog/product-catalog.js";
import type { ReferenceCandidateSelector } from "../src/reference/reference-candidate-selector.js";
import { loadSkillsFromDirectory } from "../src/policy/skills/skill-loader.js";
import { SkillRegistry } from "../src/policy/skills/skill-registry.js";
import { SkillRuntime } from "../src/policy/skills/skill-runtime.js";

export async function createTestRuntime(options: {
  catalog?: ProductCatalog;
  referenceCandidateSelector?: ReferenceCandidateSelector;
} = {}): Promise<{
  runtime: RuntimeService;
  sessions: InMemorySessionStore;
  events: InMemoryConversationEventStore;
  flowResults: InMemoryFlowResultStore;
  flows: FlowRegistry;
}> {
  const flows = new FlowRegistry(await loadFlowsFromDirectory("flows"));
  const skills = new SkillRuntime(new SkillRegistry(await loadSkillsFromDirectory("conversation-skills")));
  const toolRegistry = new ToolRegistry();

  for (const tool of createBuiltInTools()) {
    toolRegistry.register(tool);
  }

  const catalog = options.catalog ?? new InMemoryProductCatalog([{
    id: "claude-test",
    tenantId: "tenant-1",
    category: "ai_api",
    name: "Claude 测试通道",
    spec: "claude",
    description: "Claude 测试商品",
    price: "0.4",
    stock: "充足",
    status: "active",
    attributes: { tags: "claude" }
  }]);
  for (const tool of createProductTools(catalog)) {
    toolRegistry.register(tool);
  }

  const sessions = new InMemorySessionStore();
  const events = new InMemoryConversationEventStore();
  const flowResults = new InMemoryFlowResultStore();
  const intents = new RuleBasedIntentRecognitionAdapter([
    testIntentDefinition("return_product", ["退货", "退款"]),
    testIntentDefinition("query_shipping", ["物流", "快递", "运单"]),
    testIntentDefinition("query_product", ["claude", "gpt", "gemini", "有货", "多少钱"]),
    testIntentDefinition("greeting", ["你好", "介绍"]),
    testIntentDefinition("request_test_quota", ["测试", "试用"]),
    testIntentDefinition("bulk_order", ["下单", "采购", "量大"])
  ]);
  const slots = new SlotManager();
  const knowledge = new InMemoryKnowledgeProvider();
  const runtime = new RuntimeService({
    sessions,
    users: new InMemoryUserStore(),
    events,
    flowResults,
    flows,
    fsm: new FsmEngine(),
    stack: new FlowStackManager(),
    slots,
    knowledge,
    tools: new ToolExecutor(toolRegistry, [{
      toolName: "searchProducts",
      fieldToSlot: {
        matchType: "match_type",
        results: "matched_products"
      }
    }]),
    agent: new DefaultAgentRuntime(flows, intents, slots, undefined, "客服 010", skills),
    ...(options.referenceCandidateSelector === undefined ? {} : { referenceCandidateSelector: options.referenceCandidateSelector })
  });

  return { runtime, sessions, events, flowResults, flows };
}

export function testIntentDefinition(intentCode: string, keywords: string[]) {
  return {
    intentCode,
    name: intentCode,
    description: keywords.join(" "),
    keywords,
    examples: keywords,
    dataAttributes: []
  };
}

export function message(text: string, overrides: Partial<IncomingMessage> = {}): IncomingMessage {
  return {
    userId: "user-1",
    sessionId: "session-1",
    tenantId: "tenant-1",
    channel: "test",
    message: text,
    metadata: {},
    ...overrides
  };
}
