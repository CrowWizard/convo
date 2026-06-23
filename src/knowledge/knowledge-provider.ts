import type { RuntimeContext } from "../runtime/runtime-context.js";

export type KnowledgeResult = {
  id: string;
  title: string;
  content: string;
  score: number;
  metadata: Record<string, unknown>;
};

export interface KnowledgeProvider {
  search(query: string, context: RuntimeContext): Promise<KnowledgeResult[]>;
}
