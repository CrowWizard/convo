import type { ChannelRegistry } from "../channels/registry.js";
import type { OutboundMessage } from "../types/channel.js";

export class OutboundMessageProcessor {
  public constructor(private readonly channels: ChannelRegistry) {}

  public async process(message: OutboundMessage): Promise<void> {
    console.log("[OutboundMessageProcessor] processing outbound message", message);
    const adapter = this.channels.get(message.channel);

    if (adapter === undefined) {
      throw new Error(`Channel adapter is not registered: ${message.channel}`);
    }

    await adapter.send(message);
    console.log("[OutboundMessageProcessor] outbound message sent", message);
  }
}
