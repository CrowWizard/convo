import { FeishuAdapter } from "./feishu/feishu.adapter.js";
import { LibredeskAdapter } from "./libredesk/libredesk.adapter.js";
import { OmnipulseAdapter } from "./omnipulse/omnipulse.adapter.js";
import { WecomKfAdapter } from "./wecom-kf/wecom-kf.adapter.js";
import { ChannelRegistry } from "./registry.js";
import type { AppEnv } from "../config/env.js";
import type { TenantConfigStore } from "../tenant/tenant-config-store.js";

export function createChannelRegistry(env: AppEnv, tenantConfigStore?: TenantConfigStore): ChannelRegistry {
  const registry = new ChannelRegistry();
  void env;

  if (tenantConfigStore !== undefined) {
    registry.register(new LibredeskAdapter([], tenantConfigStore));
    registry.register(new OmnipulseAdapter([], tenantConfigStore));
    registry.register(new FeishuAdapter([], tenantConfigStore));
    registry.register(new WecomKfAdapter([], tenantConfigStore));
  }

  return registry;
}
