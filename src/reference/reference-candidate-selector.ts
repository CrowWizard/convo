import { z } from "zod";
import { streamOpenAIResponse, type OpenAIResponsesClientConfig } from "../llm/openai-responses-client.js";
import type { ReferenceEntity } from "./reference-types.js";

export type ReferenceCandidateSelection = { entityId: string; attributeKey?: string; confidence: number };

export interface ReferenceCandidateSelector {
  select(text: string, candidates: ReferenceEntity[]): Promise<ReferenceCandidateSelection | undefined>;
}

const selectionSchema = z.object({
  entityId: z.string().min(1),
  attributeKey: z.enum(["material", "color", "size"]).nullable(),
  confidence: z.number().min(0).max(1)
}).strict();

export class OpenAIReferenceCandidateSelector implements ReferenceCandidateSelector {
  public constructor(private readonly config: OpenAIResponsesClientConfig & { model: string }) {}

  public async select(text: string, candidates: ReferenceEntity[]): Promise<ReferenceCandidateSelection | undefined> {
    if (candidates.length === 0) return undefined;
    const safeCandidates = candidates.filter((entity) => entity.sensitivity === "low").slice(-5).map((entity) => ({
      entityId: entity.id,
      kind: entity.kind,
      display: entity.display.slice(0, 120)
    }));
    if (safeCandidates.length === 0) return undefined;
    try {
      const output = await streamOpenAIResponse(this.config, {
        model: this.config.model,
        input: [
          { role: "system", content: "只从候选中识别用户指代。不能生成新的实体 ID 或业务事实。" },
          { role: "user", content: JSON.stringify({ text: text.slice(0, 500), candidates: safeCandidates }) }
        ],
        text: { format: {
          type: "json_schema",
          name: "reference_candidate",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["entityId", "attributeKey", "confidence"],
            properties: {
              entityId: { type: "string" },
              attributeKey: { type: ["string", "null"], enum: ["material", "color", "size", null] },
              confidence: { type: "number", minimum: 0, maximum: 1 }
            }
          }
        } }
      });
      const parsed = selectionSchema.parse(JSON.parse(output));
      return {
        entityId: parsed.entityId,
        confidence: parsed.confidence,
        ...(parsed.attributeKey === null ? {} : { attributeKey: parsed.attributeKey })
      };
    } catch {
      return undefined;
    }
  }
}
