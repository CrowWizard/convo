import { and, desc, eq, or, sql } from "drizzle-orm";
import type { AppDatabase } from "../../db/drizzle.js";
import { conversationEvents, conversations } from "../../db/schema/index.js";
import type { ConversationEvent } from "../../types/events.js";

export interface ConversationEventStore {
  record(event: ConversationEvent): Promise<void>;
  listRecentDialogue(input: RecentDialogueInput): Promise<DialogueMessage[]>;
}

export type RecentDialogueInput = {
  tenantId: string;
  conversationId: string;
  limit: number;
};

export type DialogueMessage = {
  role: "user" | "assistant";
  content: string;
  createdAt: Date;
};

export class PostgresConversationEventStore implements ConversationEventStore {
  public constructor(private readonly db: AppDatabase) {}

  public async record(event: ConversationEvent): Promise<void> {
    await this.db.insert(conversations).values({
      id: event.conversationId,
      tenantId: event.tenantId,
      userId: event.userId,
      channel: typeof event.payload.channel === "string" ? event.payload.channel : "unknown",
      metadata: conversationMetadataFromEvent(event.payload)
    }).onConflictDoUpdate({
      target: conversations.id,
      set: { updatedAt: new Date() }
    });

    await this.db.insert(conversationEvents).values({
      tenantId: event.tenantId,
      conversationId: event.conversationId,
      userId: event.userId,
      sessionId: event.sessionId,
      type: event.type,
      payload: event.payload
    });
  }

  public async listRecentDialogue(input: RecentDialogueInput): Promise<DialogueMessage[]> {
    const rows = await this.db.select({
      type: conversationEvents.type,
      payload: conversationEvents.payload,
      createdAt: conversationEvents.createdAt
    }).from(conversationEvents).where(and(
      eq(conversationEvents.tenantId, input.tenantId),
      eq(conversationEvents.conversationId, input.conversationId),
      or(
        and(
          eq(conversationEvents.type, "message_received"),
          sql`length(btrim(coalesce(${conversationEvents.payload}->>'message', ''))) > 0`
        ),
        and(
          eq(conversationEvents.type, "reply_sent"),
          sql`length(btrim(coalesce(${conversationEvents.payload}->>'reply', ''))) > 0`
        )
      )
    )).orderBy(desc(conversationEvents.createdAt), desc(conversationEvents.id)).limit(dialogueLimit(input.limit));

    return rows.reverse().map((row) => dialogueMessageFromEvent(row.type, row.payload, row.createdAt));
  }
}

export function dialogueMessageFromEvent(
  type: string,
  payload: Record<string, unknown>,
  createdAt: Date
): DialogueMessage {
  return {
    role: type === "message_received" ? "user" : "assistant",
    content: messageContentFromEvent(payload, type),
    createdAt
  };
}

export function messageContentFromEvent(payload: Record<string, unknown>, type: string): string {
  const value = type === "message_received" ? payload.message : payload.reply;
  return typeof value === "string" ? value : "";
}

function dialogueLimit(limit: number): number {
  return Number.isInteger(limit) && limit > 0 ? Math.min(limit, 12) : 12;
}

function conversationMetadataFromEvent(payload: Record<string, unknown>): Record<string, unknown> {
  const metadata = typeof payload.metadata === "object" && payload.metadata !== null && !Array.isArray(payload.metadata)
    ? payload.metadata as Record<string, unknown>
    : {};

  return metadata.isTest === true ? { isTest: true, source: metadata.source ?? "unknown" } : metadata;
}

export class InMemoryConversationEventStore implements ConversationEventStore {
  public readonly events: ConversationEvent[] = [];
  private readonly recordedAt: Date[] = [];

  public async record(event: ConversationEvent): Promise<void> {
    this.events.push(event);
    this.recordedAt.push(new Date());
  }

  public async listRecentDialogue(input: RecentDialogueInput): Promise<DialogueMessage[]> {
    return this.events.map((event, index) => ({ event, index }))
      .filter(({ event }) => event.tenantId === input.tenantId && event.conversationId === input.conversationId)
      .filter(({ event }) => event.type === "message_received" || event.type === "reply_sent")
      .filter(({ event }) => messageContentFromEvent(event.payload, event.type).trim().length > 0)
      .slice(-dialogueLimit(input.limit))
      .map(({ event, index }) => dialogueMessageFromEvent(
        event.type,
        event.payload,
        this.recordedAt[index] ?? new Date(index)
      ));
  }
}
