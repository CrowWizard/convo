import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { ChannelRegistry } from "../channels/registry.js";
import type { AppDatabase } from "../db/drizzle.js";
import { conversationEvents, conversations, tenantApplications } from "../db/schema/index.js";
import type { OutboundMessageQueue } from "../queue/message-queue.js";
import { channelTypeSchema } from "../types/channel.js";

const sendMessageInputSchema = z.object({ message: z.string().min(1).max(2_000) }).strict();

export async function registerApplicationApiRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  channels: ChannelRegistry,
  outboundQueue: OutboundMessageQueue
): Promise<void> {
  app.get("/api/apps/conversations", async (request, reply) => {
    const application = await authenticateApplication(db, request, reply);
    if (application === undefined) return undefined;

    const rows = await db.select().from(conversations).where(and(
      eq(conversations.tenantId, application.tenantId),
      ne(conversations.channel, "admin-test")
    )).orderBy(desc(conversations.updatedAt)).limit(20);
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      channel: row.channel,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString()
    }));
  });

  app.get("/api/apps/conversations/:conversationId/messages", async (request, reply) => {
    const application = await authenticateApplication(db, request, reply);
    if (application === undefined) return undefined;
    const conversationId = readConversationId(request, reply);
    if (conversationId === undefined) return undefined;

    const conversation = await findConversation(db, conversationId, application.tenantId);
    if (conversation === undefined) return reply.status(404).send({ error: "conversation_not_found" });
    const rows = await db.select().from(conversationEvents).where(and(
      eq(conversationEvents.conversationId, conversation.id),
      inArray(conversationEvents.type, ["message_received", "reply_sent"])
    )).orderBy(desc(conversationEvents.createdAt)).limit(20);
    return rows.reverse().map((row) => ({
      id: row.id,
      role: row.type === "message_received" ? "user" : "assistant",
      content: messageContent(row.payload, row.type),
      createdAt: row.createdAt.toISOString()
    }));
  });

  app.post("/api/apps/conversations/:conversationId/messages", async (request, reply) => {
    const application = await authenticateApplication(db, request, reply);
    if (application === undefined) return undefined;
    const conversationId = readConversationId(request, reply);
    if (conversationId === undefined) return undefined;
    const input = sendMessageInputSchema.safeParse(request.body);
    if (!input.success) return reply.status(400).send({ error: "invalid_request", details: input.error.flatten() });

    const conversation = await findConversation(db, conversationId, application.tenantId);
    if (conversation === undefined || conversation.channel === "admin-test") {
      return reply.status(404).send({ error: "conversation_not_found" });
    }
    const channel = channelTypeSchema.safeParse(conversation.channel);
    if (!channel.success || channels.get(channel.data) === undefined) {
      return reply.status(409).send({ error: "channel_not_sendable" });
    }
    const inboundEvents = await db.select().from(conversationEvents).where(and(
      eq(conversationEvents.conversationId, conversation.id),
      eq(conversationEvents.type, "message_received")
    )).orderBy(desc(conversationEvents.createdAt)).limit(1);
    const externalConversationId = readExternalConversationId(conversation.metadata, inboundEvents[0]);
    if (externalConversationId === undefined) {
      return reply.status(409).send({ error: "conversation_unavailable" });
    }

    const outboundMessage = {
      id: randomUUID(),
      tenantId: application.tenantId,
      channel: channel.data,
      externalConversationId,
      content: input.data.message,
      createdAt: new Date().toISOString()
    };
    try {
      await outboundQueue.enqueue(outboundMessage);
      return reply.status(202).send({ id: outboundMessage.id, status: "queued" });
    } catch (error) {
      request.log.error({ error, applicationId: application.id, conversationId }, "application API outbound queue unavailable");
      return reply.status(503).send({ error: "outbound_queue_unavailable" });
    }
  });
}

async function authenticateApplication(db: AppDatabase, request: FastifyRequest, reply: FastifyReply) {
  const apiKey = readBearerToken(request.headers.authorization);
  if (apiKey === undefined) {
    request.log.warn({
      authorizationPresent: request.headers.authorization !== undefined,
      authorizationScheme: authorizationScheme(request.headers.authorization)
    }, "application API authentication rejected: missing Bearer token");
    reply.status(401).send({ error: "unauthorized" });
    return undefined;
  }

  const hash = createHash("sha256").update(apiKey).digest("hex");
  const rows = await db.select().from(tenantApplications).where(and(
    eq(tenantApplications.keyHash, hash),
    eq(tenantApplications.active, true)
  )).limit(1);
  const application = rows[0];
  if (application === undefined) {
    request.log.warn({
      keyPrefix: apiKey.slice(0, 13),
      keyLength: apiKey.length,
      keyHashPrefix: hash.slice(0, 12)
    }, "application API authentication rejected: key not found or inactive");
    reply.status(401).send({ error: "unauthorized" });
    return undefined;
  }

  request.log.info({
    applicationId: application.id,
    tenantId: application.tenantId,
    keyPrefix: application.keyPrefix
  }, "application API authentication accepted");
  await db.update(tenantApplications).set({ lastUsedAt: new Date(), updatedAt: new Date() })
    .where(eq(tenantApplications.id, application.id));
  return application;
}

function authorizationScheme(authorization: string | undefined): string | undefined {
  return authorization?.trim().split(/\s+/, 1)[0];
}

function readBearerToken(authorization: string | undefined): string | undefined {
  if (authorization === undefined) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return match?.[1]?.trim() || undefined;
}

async function findConversation(db: AppDatabase, conversationId: string, tenantId: string) {
  const rows = await db.select().from(conversations).where(and(
    eq(conversations.id, conversationId),
    eq(conversations.tenantId, tenantId)
  )).limit(1);
  return rows[0];
}

function readConversationId(request: FastifyRequest, reply: FastifyReply): string | undefined {
  const value = (request.params as Record<string, unknown>).conversationId;
  if (typeof value === "string" && value.length > 0) return value;
  reply.status(400).send({ error: "invalid_conversation_id" });
  return undefined;
}

function readExternalConversationId(
  metadata: Record<string, unknown>,
  inboundEvent: typeof conversationEvents.$inferSelect | undefined
): string | undefined {
  const conversationId = readString(metadata.externalConversationId);
  if (conversationId !== undefined) return conversationId;
  if (inboundEvent === undefined) return undefined;
  const eventMetadata = readRecord(inboundEvent.payload.metadata);
  return readString(eventMetadata?.externalConversationId) ?? inboundEvent.sessionId;
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function messageContent(payload: Record<string, unknown>, type: string): string {
  const value = type === "message_received" ? payload.message : payload.reply;
  return typeof value === "string" ? value : "";
}
