export type SafeReplyPlan = {
  facts: string[];
  cannotClaim: string[];
  allowedNextAction?: string;
  maxQuestions: 0 | 1;
  maxSentences: 1 | 2 | 3;
  tone: "casual" | "warm" | "firm" | "professional";
  avoidPhrases: string[];
  fallbackReply: string;
};

export type RenderedSafeReply = {
  reply: string;
  blocked: boolean;
  reason?: string;
};
