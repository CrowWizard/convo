import {
  streamOpenAIResponse,
  type OpenAIJsonSchemaFormat,
  type OpenAIResponsesClientConfig
} from "../llm/openai-responses-client.js";

export type PlatformLlmTarget = "intent" | "customer_chat";

export type PlatformLlmConnection = {
  configured: boolean;
  model: string | null;
  baseURL: string;
  hasApiKey: boolean;
  capabilities: string[];
};

export type PlatformLlmStatus = {
  intent: PlatformLlmConnection;
  customerChat: PlatformLlmConnection;
};

type PlatformLlmConfig = OpenAIResponsesClientConfig & {
  model?: string;
};

export class PlatformLlmHealthService {
  public constructor(
    private readonly intent: PlatformLlmConfig,
    private readonly customerChat: PlatformLlmConfig
  ) {}

  public status(): PlatformLlmStatus {
    return {
      intent: connectionStatus(this.intent, ["responses", "streaming", "strict_json_schema"]),
      customerChat: connectionStatus(this.customerChat, ["responses", "streaming"])
    };
  }

  public async test(target: PlatformLlmTarget): Promise<{output: string; capabilities: string[]}> {
    const config = target === "intent" ? this.intent : this.customerChat;
    if (!isConfigured(config)) throw new Error(`${target === "intent" ? "Intento" : "CustomerChat"} LLM 未配置完整`);

    const request = target === "intent"
      ? {
        model: config.model,
        input: "返回健康检查结果。",
        text: {format: HEALTH_CHECK_FORMAT}
      }
      : {model: config.model, input: "只回复：健康检查通过"};
    const output = await streamOpenAIResponse(config, request);

    if (target === "intent") {
      const parsed = JSON.parse(output) as {ok?: unknown};
      if (parsed.ok !== true) throw new Error("Intento strict JSON Schema 健康检查结果无效");
    } else if (output.length === 0) {
      throw new Error("CustomerChat Responses API 返回空文本");
    }

    return {
      output: output.slice(0, 200),
      capabilities: target === "intent" ? ["responses", "streaming", "strict_json_schema"] : ["responses", "streaming"]
    };
  }
}

const HEALTH_CHECK_FORMAT: OpenAIJsonSchemaFormat = {
  type: "json_schema",
  name: "platform_llm_health",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["ok"],
    properties: {ok: {type: "boolean", const: true}}
  }
};

function connectionStatus(config: PlatformLlmConfig, capabilities: string[]): PlatformLlmConnection {
  return {
    configured: isConfigured(config),
    model: config.model ?? null,
    baseURL: publicBaseURL(config.baseURL ?? "https://api.openai.com/v1"),
    hasApiKey: Boolean(config.apiKey),
    capabilities
  };
}

function isConfigured(config: PlatformLlmConfig): config is PlatformLlmConfig & {model: string; apiKey: string} {
  return Boolean(config.model && config.apiKey);
}

function publicBaseURL(value: string): string {
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "invalid_url";
  }
}
