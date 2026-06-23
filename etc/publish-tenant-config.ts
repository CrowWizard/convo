import { readFile } from "node:fs/promises";
import { z } from "zod";
import { createDatabase } from "../src/db/drizzle.js";
import {
  tenantAgents,
  tenantChannelConfigs,
  tenantFlowVersions,
  tenantIntentVersions,
  tenants
} from "../src/db/schema/index.js";
import { loadFlowsFromDirectory } from "../src/flow/flow-loader.js";
import { IntentDefinitionSchema } from "../src/intent/intento-types.js";
import { ChannelType } from "../src/types/channel.js";

const intentsConfigSchema = z.object({
  projectDescription: z.string().min(1),
  intents: z.array(IntentDefinitionSchema)
});

async function publishTenantConfig() {
  const databaseUrl = requiredEnv("DATABASE_URL");
  const tenantId = process.env.TENANT_ID ?? "default";
  const tenantName = process.env.TENANT_NAME ?? tenantId;
  const agentId = process.env.AGENT_ID ?? "default";
  const agentName = process.env.AGENT_NAME ?? process.env.CUSTOMER_CHAT_AGENT_NAME ?? "客服 010";
  const flowDirectory = process.env.FLOW_DIRECTORY ?? "flows";
  const version = parsePositiveInt(process.env.PUBLISHED_VERSION ?? "1", "PUBLISHED_VERSION");
  const { db, client } = createDatabase(databaseUrl);

  try {
    const flows = await loadFlowsFromDirectory(flowDirectory);
    const intentsConfig = await loadIntentsConfig(process.env.INTENTO_INTENTS_CONFIG);

    await db.insert(tenants).values({
      id: tenantId,
      name: tenantName,
      status: "active",
      settings: {}
    }).onConflictDoUpdate({
      target: tenants.id,
      set: { name: tenantName, status: "active", updatedAt: new Date() }
    });

    await db.insert(tenantAgents).values({
      tenantId,
      agentId,
      displayName: agentName,
      personaPrompt: "",
      isDefault: true,
      status: "active",
      settings: {}
    }).onConflictDoUpdate({
      target: [tenantAgents.tenantId, tenantAgents.agentId],
      set: {
        displayName: agentName,
        isDefault: true,
        status: "active",
        updatedAt: new Date()
      }
    });

    for (const flow of flows) {
      await db.insert(tenantFlowVersions).values({
        tenantId,
        flowName: flow.name,
        version,
        status: "published",
        definition: flow,
        publishedAt: new Date()
      }).onConflictDoUpdate({
        target: [tenantFlowVersions.tenantId, tenantFlowVersions.flowName, tenantFlowVersions.version],
        set: {
          status: "published",
          definition: flow,
          publishedAt: new Date(),
          updatedAt: new Date()
        }
      });
    }

    if (intentsConfig !== undefined) {
      await db.insert(tenantIntentVersions).values({
        tenantId,
        version,
        status: "published",
        projectDescription: intentsConfig.projectDescription,
        intents: intentsConfig.intents,
        publishedAt: new Date()
      }).onConflictDoUpdate({
        target: [tenantIntentVersions.tenantId, tenantIntentVersions.version],
        set: {
          status: "published",
          projectDescription: intentsConfig.projectDescription,
          intents: intentsConfig.intents,
          publishedAt: new Date(),
          updatedAt: new Date()
        }
      });
    }

    await publishLibredeskConfig(db, tenantId);
    console.log(`[tenant:publish] tenant=${tenantId} version=${version} flows=${flows.length} intents=${intentsConfig?.intents.length ?? 0}`);
  } finally {
    await client.end();
  }
}

async function loadIntentsConfig(configPath: string | undefined) {
  if (configPath === undefined || configPath.length === 0) {
    return undefined;
  }

  const raw = await readFile(configPath, "utf8");
  return intentsConfigSchema.parse(JSON.parse(raw));
}

async function publishLibredeskConfig(db: ReturnType<typeof createDatabase>["db"], tenantId: string): Promise<void> {
  if (process.env.LIBREDESK_WEBHOOK_SECRET === undefined) {
    return;
  }

  await db.insert(tenantChannelConfigs).values({
    tenantId,
    channel: ChannelType.Libredesk,
    externalTenantId: process.env.LIBREDESK_TENANT_ID,
    inboxId: process.env.LIBREDESK_INBOX_ID,
    status: "active",
    config: {
      webhookSecret: process.env.LIBREDESK_WEBHOOK_SECRET,
      apiBaseUrl: process.env.LIBREDESK_API_BASE_URL,
      apiKey: process.env.LIBREDESK_API_KEY,
      apiSecret: process.env.LIBREDESK_API_SECRET,
      sendTimeoutMs: process.env.LIBREDESK_SEND_TIMEOUT_MS === undefined
        ? undefined
        : parsePositiveInt(process.env.LIBREDESK_SEND_TIMEOUT_MS, "LIBREDESK_SEND_TIMEOUT_MS")
    }
  }).onConflictDoUpdate({
    target: [tenantChannelConfigs.tenantId, tenantChannelConfigs.channel],
    set: {
      externalTenantId: process.env.LIBREDESK_TENANT_ID,
      inboxId: process.env.LIBREDESK_INBOX_ID,
      status: "active",
      config: {
        webhookSecret: process.env.LIBREDESK_WEBHOOK_SECRET,
        apiBaseUrl: process.env.LIBREDESK_API_BASE_URL,
        apiKey: process.env.LIBREDESK_API_KEY,
        apiSecret: process.env.LIBREDESK_API_SECRET,
        sendTimeoutMs: process.env.LIBREDESK_SEND_TIMEOUT_MS === undefined
          ? undefined
          : parsePositiveInt(process.env.LIBREDESK_SEND_TIMEOUT_MS, "LIBREDESK_SEND_TIMEOUT_MS")
      },
      updatedAt: new Date()
    }
  });
}

function requiredEnv(name: string): string {
  const value = process.env[name];

  if (value === undefined || value.length === 0) {
    throw new Error(`${name} 环境变量未设置`);
  }

  return value;
}

function parsePositiveInt(value: string, name: string): number {
  const parsed = Number.parseInt(value, 10);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} 必须是正整数`);
  }

  return parsed;
}

publishTenantConfig().catch((error) => {
  console.error("[tenant:publish] 失败:", error);
  process.exit(1);
});
