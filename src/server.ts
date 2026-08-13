import { loadEnv } from "./config/env.js";
import { createApp } from "./app.js";
import { createChannelRegistry } from "./channels/channel-container.js";
import { BullMqChannelMessageWorker } from "./queue/message-worker.js";
import { BullMqIncomingMessageQueue, BullMqOutboundMessageQueue } from "./queue/message-queue.js";
import { ChannelMessageProcessor } from "./queue/message-processor.js";
import { OutboundMessageProcessor } from "./queue/outbound-message-processor.js";
import { BullMqOutboundMessageWorker } from "./queue/outbound-message-worker.js";
import { RedisMessageDeduplicator } from "./queue/message-deduplicator.js";
import { RedisSessionLock } from "./queue/session-lock.js";
import { createRuntimeContainer } from "./runtime/runtime-container.js";
import { createDatabase } from "./db/drizzle.js";
import { CachedTenantConfigStore, PostgresTenantConfigStore } from "./tenant/tenant-config-store.js";
import { ProductImportProcessor } from "./products/import/product-import-processor.js";
import { BullMqProductImportQueue, BullMqProductImportWorker } from "./products/import/product-import-queue.js";
import { FeishuWsClientManager } from "./channels/feishu/feishu-ws-client-manager.js";
import { ProductSyncScheduler } from "./products/import/product-sync-scheduler.js";
import { OpenAIGreetingGenerator } from "./admin/greeting-generator.js";
import { PlatformLlmHealthService } from "./admin/platform-llm-health.js";
import { RuntimeIntentDryRunService } from "./admin/intent-dry-run.js";
import { StoreBackedTenantRuntimeConfigResolver } from "./runtime/tenant-runtime-config.js";

const env = loadEnv();
const channelDb = createDatabase(env.DATABASE_URL);
const channelTenantStore = new CachedTenantConfigStore(new PostgresTenantConfigStore(channelDb.db));
const runtime = await createRuntimeContainer(env);
const channels = createChannelRegistry(env, channelTenantStore);

const queue = new BullMqIncomingMessageQueue(env.REDIS_URL);
const outboundQueue = new BullMqOutboundMessageQueue(env.REDIS_URL);
const deduplicator = new RedisMessageDeduplicator(env.REDIS_URL);
const messageLock = new RedisSessionLock(env.REDIS_URL);
const processor = new ChannelMessageProcessor(runtime, channels, deduplicator, outboundQueue, messageLock);
const outboundProcessor = new OutboundMessageProcessor(channels);
const worker = new BullMqChannelMessageWorker(env.REDIS_URL, processor);
const outboundWorker = new BullMqOutboundMessageWorker(env.REDIS_URL, outboundProcessor);
const productImportQueue = new BullMqProductImportQueue(env.REDIS_URL);
const productImportProcessor = new ProductImportProcessor(channelDb.db, env);
const productImportWorker = new BullMqProductImportWorker(env.REDIS_URL, productImportProcessor);
const productSyncScheduler = new ProductSyncScheduler(channelDb.db, productImportQueue);
productSyncScheduler.start();
const feishuWsClientManager = new FeishuWsClientManager({ db: channelDb.db, queue });
await feishuWsClientManager.start();
const greetingGenerator = env.CUSTOMER_CHAT_MODEL !== undefined && env.CUSTOMER_CHAT_API_KEY !== undefined
  ? new OpenAIGreetingGenerator({
    model: env.CUSTOMER_CHAT_MODEL,
    apiKey: env.CUSTOMER_CHAT_API_KEY,
    timeoutMs: env.CUSTOMER_CHAT_TIMEOUT_MS,
    ...(env.CUSTOMER_CHAT_BASE_URL === undefined ? {} : {baseURL: env.CUSTOMER_CHAT_BASE_URL})
  })
  : undefined;
const platformLlmHealth = new PlatformLlmHealthService({
  ...(env.INTENTO_MODEL === undefined ? {} : {model: env.INTENTO_MODEL}),
  ...(env.INTENTO_API_KEY === undefined ? {} : {apiKey: env.INTENTO_API_KEY}),
  ...(env.INTENTO_BASE_URL === undefined ? {} : {baseURL: env.INTENTO_BASE_URL})
}, {
  ...(env.CUSTOMER_CHAT_MODEL === undefined ? {} : {model: env.CUSTOMER_CHAT_MODEL}),
  ...(env.CUSTOMER_CHAT_API_KEY === undefined ? {} : {apiKey: env.CUSTOMER_CHAT_API_KEY}),
  ...(env.CUSTOMER_CHAT_BASE_URL === undefined ? {} : {baseURL: env.CUSTOMER_CHAT_BASE_URL}),
  timeoutMs: env.CUSTOMER_CHAT_TIMEOUT_MS
});
const intentDryRun = new RuntimeIntentDryRunService(new StoreBackedTenantRuntimeConfigResolver(channelTenantStore, {
  intentoModel: env.INTENTO_MODEL,
  intentoBaseUrl: env.INTENTO_BASE_URL,
  intentoApiKey: env.INTENTO_API_KEY,
  defaultAgentName: env.CUSTOMER_CHAT_AGENT_NAME
}));

const app = await createApp(runtime, {
  channels,
   queue,
   outboundQueue,
   admin: {
     db: channelDb.db,
     redisUrl: env.REDIS_URL,
     productImportQueue,
     feishuWsStatusProvider: feishuWsClientManager,
     platformLlmHealth,
     intentDryRun,
     ...(greetingGenerator === undefined ? {} : {greetingGenerator})
   }

});

let shuttingDown = false;

const cleanup = async (signal: NodeJS.Signals) => {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  console.log(`[server] received ${signal}, shutting down...`);

  try {
    await app.close();
    await worker.close();
    await outboundWorker.close();
    await productImportWorker.close();
    productSyncScheduler.stop();
    await feishuWsClientManager.close();
    await queue.close();
    await outboundQueue.close();
    await productImportQueue.close();
    await deduplicator.close();
    await messageLock.close();
    await runtime.close();
    await channelDb.client.end();
    console.log("[server] shutdown complete");
    process.exit(0);
  } catch (error) {
    console.error("[server] shutdown failed", error);
    process.exit(1);
  }
};

process.once("SIGTERM", (signal) => { void cleanup(signal); });
process.once("SIGINT", (signal) => { void cleanup(signal); });

await app.listen({ port: env.PORT, host: "0.0.0.0" });
