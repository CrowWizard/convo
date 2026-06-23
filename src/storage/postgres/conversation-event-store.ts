import type { AppDatabase } from "../../db/drizzle.js";
import { conversationEvents, conversations } from "../../db/schema/index.js";
import type { ConversationEvent } from "../../types/events.js";

export interface ConversationEventStore {
  record(event: ConversationEvent): Promise<void>;
}

export class PostgresConversationEventStore implements ConversationEventStore {
  public constructor(private readonly db: AppDatabase) {}

  public async record(event: ConversationEvent): Promise<void> {
    await this.db.insert(conversations).values({
      id: event.conversationId,
      tenantId: event.tenantId,
      userId: event.userId,
      channel: typeof event.payload.channel === "string" ? event.payload.channel : "unknown",
      metadata: {}
    }).onConflictDoNothing();

    await this.db.insert(conversationEvents).values({
      tenantId: event.tenantId,
      conversationId: event.conversationId,
      userId: event.userId,
      sessionId: event.sessionId,
      type: event.type,
      payload: event.payload
    });
  }
}

export class InMemoryConversationEventStore implements ConversationEventStore {
  public readonly events: ConversationEvent[] = [];

  public async record(event: ConversationEvent): Promise<void> {
    this.events.push(event);
  }
}
