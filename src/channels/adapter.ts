import type { ChannelType, NormalizedIncomingMessage, OutboundMessage } from "../types/channel.js";

export interface ChannelAdapter {
  readonly channel: ChannelType;

  verify(request: unknown): Promise<{ tenantId: string; challenge?: string | undefined } | null>;

  normalize(tenantId: string, payload: unknown): Promise<NormalizedIncomingMessage[]>;

  send(message: OutboundMessage): Promise<void>;
}
