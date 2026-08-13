import {z} from 'zod';
import type {
  IntentoConfig,
  IRSResult,
  QueryExpansionResult,
  IntentDefinition,
} from './intento-types.js';
import {IRSOutputSchema} from './intento-types.js';
import {buildIRSPrompt, buildQueryExpansionPrompt} from './intento-prompt.js';
import {streamOpenAIResponse, type OpenAIJsonSchemaFormat} from '../llm/openai-responses-client.js';

function extractFirstJsonObject(text: string): unknown | null {
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      let depth = 0;
      let inString = false;
      let escape = false;

      for (let j = i; j < text.length; j++) {
        const ch = text[j];

        if (escape) {
          escape = false;
          continue;
        }

        if (ch === '\\' && inString) {
          escape = true;
          continue;
        }

        if (ch === '"' && !escape) {
          inString = !inString;
          continue;
        }

        if (inString) continue;

        if (ch === '{') depth++;
        if (ch === '}') {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(text.slice(i, j + 1));
            } catch {
              break;
            }
          }
        }
      }
    }
  }
  return null;
}

async function callOpenAI(
  config: IntentoConfig,
  prompt: string,
  format: OpenAIJsonSchemaFormat
): Promise<string> {
  const baseURL = config.baseURL ?? 'https://api.openai.com/v1';
  const url = `${baseURL.replace(/\/+$/, '')}/responses`;
  const request = {
    model: config.model,
    input: prompt,
    text: {format},
    ...(config.temperature === undefined ? {} : {temperature: config.temperature}),
  };

  console.log('[Intento] 请求:', url, 'model:', config.model);
  const clientConfig = {
    ...(config.baseURL === undefined ? {} : {baseURL: config.baseURL}),
    ...(config.apiKey === undefined ? {} : {apiKey: config.apiKey}),
    ...(config.timeoutMs === undefined ? {} : {timeoutMs: config.timeoutMs}),
  };
  const text = await streamOpenAIResponse(clientConfig, request);
  console.log('[Intento] 流式响应完成，长度:', text.length);
  return text;
}

function createIRSResponseFormat(intents: IntentDefinition[]): OpenAIJsonSchemaFormat {
  const dataProperties: Record<string, Record<string, unknown>> = {};
  const attributeTypes = new Map<string, string>();

  for (const intent of intents) {
    for (const attribute of intent.dataAttributes) {
      const normalizedType = normalizeAttributeType(attribute.type);
      if (!SUPPORTED_ATTRIBUTE_TYPES.has(normalizedType)) {
        throw new Error(`不支持的 Slot 类型: ${attribute.id}=${attribute.type}`);
      }
      const existingType = attributeTypes.get(attribute.id);

      if (existingType !== undefined && existingType !== normalizedType) {
        throw new Error(`Slot 类型冲突: ${attribute.id} 同时声明为 ${existingType} 和 ${normalizedType}`);
      }

      attributeTypes.set(attribute.id, normalizedType);
      dataProperties[attribute.id] = createNullableAttributeSchema(normalizedType);
    }
  }
  const intentCodes = intents.map((intent) => intent.intentCode);
  const attributeIds = Object.keys(dataProperties);

  return {
    type: 'json_schema',
    name: 'intent_recognition',
    strict: true,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['code', 'output'],
      properties: {
        code: {enum: ['intent-recognized', 'need-more-info', 'intent-not-recognized']},
        output: {
          type: 'object',
          additionalProperties: false,
          required: ['intent_code', 'data', 'reply_hint', 'reply_hint_slot', 'missing_data', 'message'],
          properties: {
            intent_code: {enum: [...intentCodes, null]},
            data: {
              type: ['object', 'null'],
              additionalProperties: false,
              required: Object.keys(dataProperties),
              properties: dataProperties,
            },
            reply_hint: {type: ['string', 'null']},
            reply_hint_slot: {enum: [...attributeIds, null]},
            missing_data: attributeIds.length === 0
              ? {type: ['array', 'null'], items: {type: 'string'}, maxItems: 0}
              : {type: ['array', 'null'], items: {enum: attributeIds}},
            message: {type: ['string', 'null']},
          },
        },
      },
    },
  };
}

function createNullableAttributeSchema(type: string): Record<string, unknown> {
  const normalizedType = normalizeAttributeType(type);
  if (normalizedType === 'integer') return {type: ['integer', 'null']};
  if (normalizedType === 'number') return {type: ['number', 'null']};
  if (normalizedType === 'boolean') return {type: ['boolean', 'null']};
  if (normalizedType === 'array') return {type: ['array', 'null'], items: {type: 'string'}};
  return {type: ['string', 'null']};
}

function normalizeAttributeType(type: string): string {
  return type.trim().toLowerCase();
}

const SUPPORTED_ATTRIBUTE_TYPES = new Set(['string', 'integer', 'number', 'boolean', 'array']);

const QUERY_EXPANSION_FORMAT: OpenAIJsonSchemaFormat = {
  type: 'json_schema',
  name: 'query_expansion',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['code', 'output'],
    properties: {
      code: {enum: ['success', 'error']},
      output: {
        type: 'object',
        additionalProperties: false,
        required: ['query', 'message'],
        properties: {
          query: {type: ['string', 'null']},
          message: {type: ['string', 'null']},
        },
      },
    },
  },
};

function normalizeIRSResponse(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const response = value as {code?: string; output?: Record<string, unknown>};
  const output = response.output;
  if (output === undefined) return value;

  if (response.code === 'intent-recognized') {
    const data = typeof output.data === 'object' && output.data !== null
      ? Object.fromEntries(Object.entries(output.data).filter(([, item]) => item !== null))
      : {};
    return {
      code: response.code,
      output: {
        intent_code: output.intent_code,
        data,
        ...(output.reply_hint === null ? {} : {reply_hint: output.reply_hint}),
        ...(output.reply_hint_slot === null ? {} : {reply_hint_slot: output.reply_hint_slot}),
      },
    };
  }

  if (response.code === 'need-more-info') {
    return {code: response.code, output: {data: {missing_data: output.missing_data}}};
  }

  if (response.code === 'intent-not-recognized') {
    return {code: response.code, output: {message: output.message}};
  }

  return value;
}

function isConfiguredIRSOutput(value: z.infer<typeof IRSOutputSchema>, intents: IntentDefinition[]): boolean {
  if (value.code !== 'intent-recognized') return true;
  const intent = intents.find((item) => item.intentCode === value.output.intent_code);
  if (intent === undefined) return false;
  const allowedSlots = new Set(intent.dataAttributes.map((attribute) => attribute.id));
  if (Object.keys(value.output.data).some((slot) => !allowedSlots.has(slot))) return false;
  if (value.output.reply_hint_slot === undefined) return true;
  return allowedSlots.has(value.output.reply_hint_slot);
}

export class Intento {
  private config: IntentoConfig;
  private readonly responseFormat: OpenAIJsonSchemaFormat;

  constructor(config: IntentoConfig) {
    if (!config.projectDescription || config.projectDescription.trim() === '') {
      throw new Error('projectDescription 不能为空');
    }
    if (!config.intents || config.intents.length === 0) {
      throw new Error('intents 不能为空');
    }
    if (!config.model) {
      throw new Error('model 不能为空');
    }

    this.config = config;
    this.responseFormat = createIRSResponseFormat(config.intents);
  }

  async recognize(userInput: string, currentSlots?: Record<string, unknown>): Promise<IRSResult> {
    if (!userInput || userInput.trim() === '') {
      return {success: false, error: 'userInput 不能为空'};
    }

    let query = userInput;
    let expansionFailed = false;

    if (this.config.features?.queryExpansion) {
      const expansionResult = await this.expandQuery(userInput);
      if (expansionResult.success && expansionResult.query) {
        query = expansionResult.query;
      } else {
        expansionFailed = true;
      }
    }

    const maxAttempts = this.config.maxAttempts ?? 1;
    const prompt = buildIRSPrompt(
      this.config.projectDescription,
      this.config.intents,
      query,
      currentSlots
    );

    console.log('[Intento] === recognize ===');
    console.log('[Intento] userInput:', query);
    console.log('[Intento] prompt 长度:', prompt.length, '字符');

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const text = await callOpenAI(this.config, prompt, this.responseFormat);

        console.log('[Intento] LLM 输出:', text.slice(0, 300));

        const jsonObj = extractFirstJsonObject(text);

        if (jsonObj !== null) {
          const parsed = IRSOutputSchema.safeParse(normalizeIRSResponse(jsonObj));
          if (parsed.success && isConfiguredIRSOutput(parsed.data, this.config.intents)) {
            console.log('[Intento] 解析成功:', JSON.stringify(parsed.data));
            return {
              success: true,
              output: parsed.data,
              ...(expansionFailed ? {warning: 'query expansion 失败，使用原始输入'} : {}),
            };
          }
          console.log('[Intento] 输出校验失败:', parsed.success ? 'intent 或 slot 未在当前配置中' : parsed.error.message);
        }

        if (attempt === maxAttempts) {
          return {
            success: false,
            error: jsonObj !== null ? '输出校验失败' : 'LLM 输出无法解析为 JSON',
            ...(expansionFailed ? {warning: 'query expansion 失败，使用原始输入'} : {}),
          };
        }
      } catch (error) {
        console.log(`[Intento] 第${attempt}次调用失败:`, String(error));
        if (attempt === maxAttempts) {
          return {
            success: false,
            error: `LLM 调用失败: ${String(error)}`,
            ...(expansionFailed ? {warning: 'query expansion 失败，使用原始输入'} : {}),
          };
        }
      }
    }

    return {success: false, error: '未知错误'};
  }

  async expandQuery(userInput: string): Promise<QueryExpansionResult> {
    if (!userInput || userInput.trim() === '') {
      return {success: false, error: 'userInput 不能为空'};
    }

    try {
      const prompt = buildQueryExpansionPrompt(
        this.config.projectDescription,
        this.config.intents,
        userInput
      );

      const text = await callOpenAI(this.config, prompt, QUERY_EXPANSION_FORMAT);
      const jsonObj = extractFirstJsonObject(text) as Record<string, unknown> | null;

      if (jsonObj === null) {
        return {success: false, error: 'Query expansion 输出无法解析为 JSON'};
      }

      const output = jsonObj.output as Record<string, unknown> | undefined;

      if (jsonObj.code === 'success' && output?.query) {
        return {success: true, query: String(output.query)};
      }

      return {success: false, error: output?.message ? String(output.message) : 'Query expansion 返回错误'};
    } catch (error) {
      console.log('[Intento] expandQuery 失败:', String(error));
      return {success: false, error: 'Query expansion 失败'};
    }
  }

  getIntentTree(): IntentNode | null {
    if (this.config.intents.length === 0) return null;

    const childMap = new Map<string, IntentDefinition[]>();
    const roots: IntentDefinition[] = [];
    const orphans: IntentDefinition[] = [];

    for (const intent of this.config.intents) {
      if (!intent.parent) {
        roots.push(intent);
      } else {
        const parentExists = this.config.intents.some(
          (i: IntentDefinition) => i.intentCode === intent.parent
        );
        if (parentExists) {
          const children = childMap.get(intent.parent) ?? [];
          children.push(intent);
          childMap.set(intent.parent, children);
        } else {
          orphans.push(intent);
        }
      }
    }

    const effectiveRoots = [...roots, ...orphans];

    if (effectiveRoots.length === 0) return null;

    const buildNode = (intent: IntentDefinition): IntentNode => {
      const children = childMap.get(intent.intentCode) ?? [];
      return {
        intentCode: intent.intentCode,
        name: intent.name,
        children: children.map(buildNode),
      };
    };

    if (effectiveRoots.length === 1 && effectiveRoots[0] !== undefined) {
      return buildNode(effectiveRoots[0]);
    }

    return {
      intentCode: '__root__',
      name: 'root',
      children: effectiveRoots.map(buildNode),
    };
  }

  getIntentsByParent(parentCode?: string): IntentDefinition[] {
    if (!parentCode) {
      return this.config.intents.filter((i: IntentDefinition) => !i.parent);
    }
    return this.config.intents.filter((i: IntentDefinition) => i.parent === parentCode);
  }

  getIntent(intentCode: string): IntentDefinition | undefined {
    return this.config.intents.find((i: IntentDefinition) => i.intentCode === intentCode);
  }
}

export type IntentNode = {
  intentCode: string;
  name: string;
  children: IntentNode[];
};
