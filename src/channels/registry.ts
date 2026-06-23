import type { ChannelAdapter } from "./adapter.js";
import type { ChannelType } from "../types/channel.js";

export class ChannelRegistry {
  private readonly adapters = new Map<ChannelType, ChannelAdapter>();

  public register(adapter: ChannelAdapter): void {
    if (this.adapters.has(adapter.channel)) {
      throw new Error(`Channel adapter already registered: ${adapter.channel}`);
    }

    this.adapters.set(adapter.channel, adapter);
  }

  public get(channel: string): ChannelAdapter | undefined {
    return this.adapters.get(channel as ChannelType);
  }
}
