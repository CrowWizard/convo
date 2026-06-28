import { LibredeskAdapter } from "./libredesk/libredesk.adapter.js";
import { ChannelRegistry } from "./registry.js";
import type { AppEnv } from "../config/env.js";
import type { TenantConfigStore } from "../tenant/tenant-config-store.js";

export function createChannelRegistry(env: AppEnv, tenantConfigStore?: TenantConfigStore): ChannelRegistry {
  const registry = new ChannelRegistry();
  void env;

  if (tenantConfigStore !== undefined) {
    registry.register(new LibredeskAdapter([], tenantConfigStore));
  }

  return registry;
}
