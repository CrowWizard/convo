import type { RuntimeContext } from "../runtime/runtime-context.js";
import type { KnowledgeProvider, KnowledgeResult } from "./knowledge-provider.js";

export class InMemoryKnowledgeProvider implements KnowledgeProvider {
  public constructor(private readonly documents: KnowledgeResult[] = defaultDocuments) {}

  public async search(query: string, _context: RuntimeContext): Promise<KnowledgeResult[]> {
    const normalized = query.toLowerCase();

    return this.documents
      .map((document) => ({ document, score: this.scoreDocument(document, normalized) }))
      .filter((entry) => entry.score > 0)
      .sort((left, right) => right.score - left.score)
      .map((entry) => ({ ...entry.document, score: entry.score }));
  }

  private scoreDocument(document: KnowledgeResult, query: string): number {
    const haystack = `${document.title} ${document.content}`.toLowerCase();
    const terms = query.split(/\s+/).filter((term) => term.length > 1);
    const matches = terms.filter((term) => haystack.includes(term)).length;
    return matches / Math.max(terms.length, 1);
  }
}

const defaultDocuments: KnowledgeResult[] = [
  {
    id: "returns-policy",
    title: "退货政策",
    content: "签收后 7 天内可以申请退货，需提供订单号和联系邮箱。",
    score: 1,
    metadata: { topic: "returns" }
  },
  {
    id: "shipping-policy",
    title: "物流查询",
    content: "用户可以提供订单号查询当前物流状态。",
    score: 1,
    metadata: { topic: "shipping" }
  }
];
