import { z } from "zod";

export const ChannelType = {
  Libredesk: "libredesk",
  Omnipulse: "omnipulse",
  Feishu: "feishu",
  WecomKf: "wecom_kf",
  WechatOfficial: "wechat_official",
  Telegram: "telegram",
  Api: "api"
} as const;

export type ChannelType = (typeof ChannelType)[keyof typeof ChannelType];

export const channelTypeSchema = z.enum([
  ChannelType.Libredesk,
  ChannelType.Omnipulse,
  ChannelType.Feishu,
  ChannelType.WecomKf,
  ChannelType.WechatOfficial,
  ChannelType.Telegram,
  ChannelType.Api
]);

export const normalizedIncomingMessageSchema = z.object({
  tenantId: z.string().min(1),
  channel: channelTypeSchema,
  userId: z.string().min(1),
  sessionId: z.string().min(1),
  messageId: z.string().min(1),
  text: z.string().min(1),
  raw: z.unknown(),
  metadata: z.record(z.unknown()).default({})
});

export type NormalizedIncomingMessage = z.infer<typeof normalizedIncomingMessageSchema>;

export const outboundMessageSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  channel: channelTypeSchema,
  externalConversationId: z.string().min(1),
  content: z.string().min(1),
  createdAt: z.string().min(1)
});

export type OutboundMessage = z.infer<typeof outboundMessageSchema>;

import type { IncomingMessage } from "./message.js";

export function toIncomingMessage(normalized: NormalizedIncomingMessage): IncomingMessage {
  return {
    userId: normalized.userId,
    sessionId: normalized.sessionId,
    tenantId: normalized.tenantId,
    channel: normalized.channel,
    message: normalized.text,
    metadata: {
      ...normalized.metadata,
      messageId: normalized.messageId,
      raw: normalized.raw
    }
  };
}
