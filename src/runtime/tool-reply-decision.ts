import type { ConversationAction } from "./conversation-action.js";

export type ToolReplyDecision = {
  action: ConversationAction;
  reply?: string;
  usedToolReply: boolean;
  legacyToolReplyUsed: boolean;
  legacyToolReplySource?: "tenant_http_replyField" | undefined;
};
