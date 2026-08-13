import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { registerAdminRoutes } from "./admin/http/admin-routes.js";
import { registerChannelAdminRoutes } from "./admin/http/channel-admin-routes.js";
import { registerProductAdminRoutes } from "./admin/http/product-admin-routes.js";
import { registerChannelWebhookController } from "./api/channel-webhook.controller.js";
import { registerChatController } from "./api/chat.controller.js";
import { registerApplicationApiRoutes } from "./api/application-api-routes.js";
import type { ChannelRegistry } from "./channels/registry.js";
import type { AppDatabase } from "./db/drizzle.js";
import type { ProductImportJobQueue } from "./products/import/product-import-queue.js";
import type { IncomingMessageQueue, OutboundMessageQueue } from "./queue/message-queue.js";
import type { RuntimeService } from "./runtime/runtime.service.js";
import type { FeishuWsClientManager } from "./channels/feishu/feishu-ws-client-manager.js";
import type { GreetingGenerator } from "./admin/greeting-generator.js";
import type { PlatformLlmHealthService } from "./admin/platform-llm-health.js";
import type { IntentDryRunService } from "./admin/intent-dry-run.js";

type CreateAppOptions = {
  channels?: ChannelRegistry;
  queue?: IncomingMessageQueue;
  outboundQueue?: OutboundMessageQueue;
  admin?: {
    db: AppDatabase;
    redisUrl: string;
    productImportQueue?: ProductImportJobQueue;
    feishuWsStatusProvider?: FeishuWsClientManager;
    greetingGenerator?: GreetingGenerator;
    platformLlmHealth?: PlatformLlmHealthService;
    intentDryRun?: IntentDryRunService;
  };
};

export async function createApp(runtime: RuntimeService, options: CreateAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  registerRawJsonBodyParser(app);

  app.get("/health", async () => ({ status: "ok" }));
  await registerChatController(app, runtime);

  if (options.admin !== undefined && options.channels !== undefined && options.outboundQueue !== undefined) {
    await registerApplicationApiRoutes(app, options.admin.db, options.channels, options.outboundQueue);
  }

  if (options.admin !== undefined) {
    await registerAdminRoutes(app, { ...options.admin, runtime });
    const channelAdminOptions = options.admin.feishuWsStatusProvider === undefined
      ? { db: options.admin.db }
      : {
        db: options.admin.db,
        feishuWsStatusProvider: options.admin.feishuWsStatusProvider,
        feishuWsVerifier: options.admin.feishuWsStatusProvider
      };
    await registerChannelAdminRoutes(app, channelAdminOptions);
    const productAdminOptions = options.admin.productImportQueue === undefined
      ? { db: options.admin.db }
      : { db: options.admin.db, productImportQueue: options.admin.productImportQueue };
    await registerProductAdminRoutes(app, productAdminOptions);
  }

  if (options.channels !== undefined && options.queue !== undefined) {
    await registerChannelWebhookController(app, options.channels, options.queue);
  }

  return app;
}

type RequestWithRawBody = FastifyRequest & { rawBody?: Buffer };

function registerRawJsonBodyParser(app: FastifyInstance): void {
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (request, body, done) => {
    const rawBody = Buffer.isBuffer(body) ? body : Buffer.from(body);
    (request as RequestWithRawBody).rawBody = rawBody;

    if (rawBody.length === 0) {
      done(null, {});
      return;
    }

    try {
      done(null, JSON.parse(rawBody.toString("utf8")));
    } catch (error) {
      done(error instanceof Error ? error : new Error("Invalid JSON body"));
    }
  });

  for (const contentType of ["text/xml", "application/xml"]) {
    app.addContentTypeParser(contentType, { parseAs: "buffer" }, (request, body, done) => {
      const rawBody = Buffer.isBuffer(body) ? body : Buffer.from(body);
      (request as RequestWithRawBody).rawBody = rawBody;
      done(null, rawBody.toString("utf8"));
    });
  }
}
