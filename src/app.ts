import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { registerChannelWebhookController } from "./api/channel-webhook.controller.js";
import { registerChatController } from "./api/chat.controller.js";
import type { ChannelRegistry } from "./channels/registry.js";
import type { IncomingMessageQueue } from "./queue/message-queue.js";
import type { RuntimeService } from "./runtime/runtime.service.js";

type CreateAppOptions = {
  channels?: ChannelRegistry;
  queue?: IncomingMessageQueue;
};

export async function createApp(runtime: RuntimeService, options: CreateAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  registerRawJsonBodyParser(app);

  app.get("/health", async () => ({ status: "ok" }));
  await registerChatController(app, runtime);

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
}
