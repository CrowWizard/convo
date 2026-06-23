import type { FastifyInstance } from "fastify";
import { incomingMessageSchema } from "../types/message.js";
import { TenantNotActiveError, type RuntimeService } from "../runtime/runtime.service.js";

export async function registerChatController(app: FastifyInstance, runtime: RuntimeService): Promise<void> {
  app.post("/api/chat", async (request, reply) => {
    const message = incomingMessageSchema.safeParse(request.body);

    if (!message.success) {
      return reply.status(400).send({ error: "invalid_request", details: message.error.flatten() });
    }

    try {
      return await runtime.handleMessage(message.data);
    } catch (error) {
      if (error instanceof TenantNotActiveError) {
        return reply.status(error.statusCode).send({ error: error.code });
      }

      throw error;
    }
  });
}
