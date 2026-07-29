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

const env = loadEnv();
const channelDb = createDatabase(env.DATABASE_URL);
const channelTenantStore = new CachedTenantConfigStore(new PostgresTenantConfigStore(channelDb.db));
const runtime = await createRuntimeContainer(env);
const channels = createChannelRegistry(env, channelTenantStore);

const queue = new BullMqIncomingMessageQueue(env.REDIS_URL);
const outboundQueue = new BullMqOutboundMessageQueue(env.REDIS_URL);
const deduplicator = new RedisMessageDeduplicator(env.REDIS_URL);
const sessionLock = new RedisSessionLock(env.REDIS_URL);
const processor = new ChannelMessageProcessor(runtime, channels, deduplicator, outboundQueue, sessionLock);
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

const app = await createApp(runtime, {
  channels,
   queue,
   outboundQueue,
   admin: { db: channelDb.db, redisUrl: env.REDIS_URL, productImportQueue, feishuWsStatusProvider: feishuWsClientManager }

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
    await sessionLock.close();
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
