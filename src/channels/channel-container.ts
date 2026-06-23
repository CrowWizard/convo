import { LibredeskAdapter } from "./libredesk/libredesk.adapter.js";
import { ChannelRegistry } from "./registry.js";
import type { AppEnv } from "../config/env.js";
import type { TenantConfigStore } from "../tenant/tenant-config-store.js";

export function createChannelRegistry(env: AppEnv, tenantConfigStore?: TenantConfigStore): ChannelRegistry {
  const registry = new ChannelRegistry();

  if (tenantConfigStore !== undefined) {
    registry.register(new LibredeskAdapter([], tenantConfigStore));
    return registry;
  }

  if (env.LIBREDESK_TENANT_ID !== undefined) {
    if (env.LIBREDESK_WEBHOOK_SECRET === undefined) {
      throw new Error("LIBREDESK_WEBHOOK_SECRET is required when LIBREDESK_TENANT_ID is configured");
    }

    const sendConfigCount = [env.LIBREDESK_API_BASE_URL, env.LIBREDESK_API_KEY, env.LIBREDESK_API_SECRET]
      .filter((value) => value !== undefined).length;

    if (sendConfigCount > 0 && sendConfigCount < 3) {
      throw new Error("LIBREDESK_API_BASE_URL, LIBREDESK_API_KEY and LIBREDESK_API_SECRET must be configured together");
    }

    registry.register(new LibredeskAdapter([{
      tenantId: env.LIBREDESK_TENANT_ID,
      inboxId: env.LIBREDESK_INBOX_ID,
      webhookSecret: env.LIBREDESK_WEBHOOK_SECRET,
      apiBaseUrl: env.LIBREDESK_API_BASE_URL,
      apiKey: env.LIBREDESK_API_KEY,
      apiSecret: env.LIBREDESK_API_SECRET,
      sendTimeoutMs: env.LIBREDESK_SEND_TIMEOUT_MS
    }]));
  }

  return registry;
}
