import type { FastifyInstance } from "fastify";
import type { ChannelRegistry } from "../channels/registry.js";
import type { IncomingMessageQueue } from "../queue/message-queue.js";

export async function registerChannelWebhookController(
  app: FastifyInstance,
  channels: ChannelRegistry,
  queue: IncomingMessageQueue
): Promise<void> {
  app.post("/api/channels/:channel/:tenantId/webhook", async (request, reply) => {
    const params = request.params as { channel?: string; tenantId?: string };
    const channel = typeof params.channel === "string" ? params.channel : "";
    const routeTenantId = typeof params.tenantId === "string" ? params.tenantId : "";
    const adapter = channels.get(channel);

    if (adapter === undefined) {
      return reply.status(404).send({ error: "channel_not_found" });
    }

    try {
      const rawBody = (request as typeof request & { rawBody?: Buffer }).rawBody;
      request.log.info({
        channel,
        routeTenantId,
        rawBodyLength: rawBody?.length ?? 0
      }, "channel webhook received");

      const verification = await adapter.verify({
        tenantId: routeTenantId,
        headers: request.headers,
        body: request.body,
        rawBody,
        log: request.log
      });

      if (verification === null) {
        request.log.warn({ channel }, "channel webhook rejected by verification");
        return reply.status(401).send({ error: "invalid_signature" });
      }

      const messages = await adapter.normalize(verification.tenantId, request.body);
      request.log.info({
        channel,
        tenantId: verification.tenantId,
        accepted: messages.length,
        messageIds: messages.map((message) => message.messageId)
      }, "channel webhook normalized");

      for (const message of messages) {
        request.log.info({
          channel,
          tenantId: message.tenantId,
          messageId: message.messageId,
          sessionId: message.sessionId
        }, "channel webhook enqueueing message");
        await enqueueWithTimeout(queue, message);
      }

      return reply.status(200).send({ accepted: messages.length });
    } catch (error) {
      request.log.error({ error }, "channel webhook failed");
      return reply.status(503).send({ error: "channel_webhook_unavailable" });
    }
  });
}

async function enqueueWithTimeout(
  queue: IncomingMessageQueue,
  message: Parameters<IncomingMessageQueue["enqueue"]>[0]
): Promise<void> {
  let timeout: NodeJS.Timeout | undefined;

  try {
    await Promise.race([
      queue.enqueue(message),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error("Incoming message enqueue timed out")), 2_000);
        timeout.unref?.();
      })
    ]);
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
  }
}
