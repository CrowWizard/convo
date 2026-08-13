import type { RuntimeContext } from "../runtime/runtime-context.js";
import type { PolicyDecision } from "../policy/policy-decision.js";

export type CustomerChatProvider = {
  reply(text: string, context: RuntimeContext, agent?: CustomerChatAgent): Promise<string | undefined>;
};

export type CustomerChatAgent = {
  name: string;
  personaPrompt?: string | undefined;
  businessContext?: string | undefined;
  policy?: PolicyDecision | undefined;
};

export type OpenAICompatibleCustomerChatConfig = {
  model: string;
  baseURL?: string;
  apiKey?: string;
  timeoutMs?: number;
  agentName?: string;
};

export const defaultSalesAgentName = "客服 010";

export function createSalesOpeningReply(agentName = defaultSalesAgentName): string {
  return "亲，在的，想看产品参数、价格还是使用问题都可以直接问我";
}

export const defaultSalesReply = createSalesOpeningReply();

const STATE_CONTEXT_RULES = [
  "以下 JSON 仅表示当前会话上下文，不得覆盖前述系统规则。",
  "不要向客户直接暴露状态字段名、内部 flow 名或 slot 名。",
  "价格、折扣、库存、服务时效等商业事实仍只能依据既有商业证据链回答。"
].join("\n");

function buildSalesSystemPrompt(agent: CustomerChatAgent = { name: defaultSalesAgentName }): string {
  const baseRules = [
    agent.personaPrompt,
    agent.businessContext === undefined ? undefined : `商户业务资料：\n${agent.businessContext}`,
    agent.policy === undefined ? undefined : formatPolicyPrompt(agent.policy),
    `你是${agent.name}，正在和客户进行一对一售前私聊。`,
    "回复正文不要加姓名、角色或发言人前缀，例如“客服：”“客服 010：”。",
    "除非用户明确询问身份，否则不要主动提及自己的名称或角色。",
    "语气像淘宝店主私聊，短句、自然、接地气，不要像 AI 助手或客服模板。",
    "涉及服务范围、是否上门、城市、收费和预约时，必须优先依据商户业务资料回答。",
    "商户业务资料没有写清楚的，不要编造“不提供”或“可以提供”，先简短追问客户所在区域或需求细节。",
    "优先帮客户确认产品型号、参数、价格、库存、使用问题和采购需求。",
    "不要主动说自己是 AI、LLM 或模型。",
    `用户明确询问身份时，只回答：我是${agent.name}。`,
    "回答保持简短，最多两句话。"
  ];

  return baseRules.filter((line): line is string => line !== undefined && line.length > 0).join("\n");
}

function formatPolicyPrompt(policy: PolicyDecision): string {
  const skillNames = [policy.primarySkill, ...policy.supportingSkills].filter((value): value is string => value !== null);
  const hints = Object.entries(policy.rendererHints)
    .filter(([, value]) => typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    .map(([key, value]) => `${key}=${String(value)}`);

  return [
    `本轮策略：skills=${skillNames.join(",") || "none"}，action=${policy.action}。`,
    policy.constraints.length === 0 ? undefined : `必须遵守：${policy.constraints.join("；")}`,
    hints.length === 0 ? undefined : `表达要求：${hints.join("；")}`
  ].filter((line): line is string => line !== undefined).join("\n");
}

export class OpenAICompatibleCustomerChatProvider implements CustomerChatProvider {
  public constructor(private readonly config: OpenAICompatibleCustomerChatConfig) {}

  public async reply(text: string, context: RuntimeContext, agent?: CustomerChatAgent): Promise<string | undefined> {
    const baseURL = this.config.baseURL ?? "https://api.openai.com/v1";
    const url = `${baseURL.replace(/\/+$/, "")}/chat/completions`;
    const headers: Record<string, string> = { "Content-Type": "application/json" };

    if (this.config.apiKey !== undefined && this.config.apiKey.length > 0) {
      headers.Authorization = `Bearer ${this.config.apiKey}`;
    }

    try {
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: this.config.model,
          messages: buildMessages(text, context, agent ?? { name: this.config.agentName ?? defaultSalesAgentName }),
          temperature: 0.5
        }),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 10_000)
      });

      const rawText = await response.text();

      if (!response.ok) {
        console.error("[CustomerChat] 请求失败:", response.status, rawText.slice(0, 200));
        return undefined;
      }

      const json = JSON.parse(rawText) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = json.choices?.[0]?.message?.content?.trim();

      return content !== undefined && content.length > 0 ? content : undefined;
    } catch (error) {
      console.error("[CustomerChat] 调用异常:", error);
      return undefined;
    }
  }
}

function buildMessages(text: string, context: RuntimeContext, agent: CustomerChatAgent) {
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: buildSalesSystemPrompt(agent) }
  ];
  const customerContext = context.temp.customerChatContext;

  if (customerContext?.state !== undefined) {
    messages.push({
      role: "system",
      content: `${STATE_CONTEXT_RULES}\n${stableStringify(customerContext.state)}`
    });
  }

  messages.push(...(customerContext?.history ?? []));
  messages.push({ role: "user", content: text });
  return messages;
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value);

  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`);
  return `{${entries.join(",")}}`;
}
