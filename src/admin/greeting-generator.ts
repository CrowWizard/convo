import { streamOpenAIResponse } from "../llm/openai-responses-client.js";

export type GreetingGeneratorInput = {
  agentName: string;
  personaPrompt?: string;
  businessContext?: string;
};

export interface GreetingGenerator {
  generate(input: GreetingGeneratorInput): Promise<string>;
}

export type OpenAIGreetingGeneratorConfig = {
  model: string;
  baseURL?: string;
  apiKey: string;
  timeoutMs?: number;
};

export class OpenAIGreetingGenerator implements GreetingGenerator {
  public constructor(private readonly config: OpenAIGreetingGeneratorConfig) {}

  public async generate(input: GreetingGeneratorInput): Promise<string> {
    const greeting = await streamOpenAIResponse(this.config, {
      model: this.config.model,
      input: [
        {
          role: "system",
          content: [
            "你负责生成中文在线客服首次问候语。",
            `机器人固定身份是“${input.agentName}”，问候语必须明确包含这个完整名称。`,
            "只能输出问候语正文，不要解释，不要使用 Markdown，不得改变、缩写或编造客服名称。",
            "表达自然、可信、简短，最多两句话，不要自称 AI、模型或机器人。"
          ].join("\n")
        },
        {
          role: "user",
          content: [
            input.personaPrompt === undefined ? undefined : `客服人设：${input.personaPrompt}`,
            input.businessContext === undefined ? undefined : `商户业务资料：${input.businessContext}`,
            "请生成首次问候语。"
          ].filter((line): line is string => line !== undefined).join("\n")
        }
      ]
    });

    if (!greeting.includes(input.agentName)) {
      throw new Error("AI 生成的问候语未包含固定客服身份");
    }

    return greeting;
  }
}
