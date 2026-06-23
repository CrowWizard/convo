import {z} from 'zod';
import type {
  IntentoConfig,
  IRSResult,
  QueryExpansionResult,
  IntentDefinition,
} from './intento-types.js';
import {IRSOutputSchema} from './intento-types.js';
import {buildIRSPrompt, buildQueryExpansionPrompt} from './intento-prompt.js';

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
  prompt: string
): Promise<string> {
  const baseURL = config.baseURL ?? 'https://api.openai.com/v1';
  const url = `${baseURL.replace(/\/+$/, '')}/chat/completions`;
  const apiKey = config.apiKey ?? '';

  const body = {
    model: config.model,
    messages: [{ role: 'user', content: prompt }],
    temperature: config.temperature ?? 0.1,
  };

  console.log('[Intento] 请求:', url, 'model:', config.model);

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey.length > 0) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const rawText = await response.text();
  console.log('[Intento] 原始响应状态:', response.status);
  console.log('[Intento] 原始响应:', rawText.slice(0, 500));

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${rawText.slice(0, 200)}`);
  }

  const json = JSON.parse(rawText) as {
    choices: Array<{ message: { content: string } }>;
  };

  return json.choices[0]?.message?.content ?? '';
}

export class Intento {
  private config: IntentoConfig;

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
        const text = await callOpenAI(this.config, prompt);

        console.log('[Intento] LLM 输出:', text.slice(0, 300));

        const jsonObj = extractFirstJsonObject(text);

        if (jsonObj !== null) {
          const parsed = IRSOutputSchema.safeParse(jsonObj);
          if (parsed.success) {
            console.log('[Intento] 解析成功:', JSON.stringify(parsed.data));
            return {
              success: true,
              output: parsed.data,
              ...(expansionFailed ? {warning: 'query expansion 失败，使用原始输入'} : {}),
            };
          }
          console.log('[Intento] 输出校验失败:', parsed.error.message);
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

      const text = await callOpenAI(this.config, prompt);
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
