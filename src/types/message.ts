import { z } from "zod";

export const incomingMessageSchema = z.object({
  userId: z.string().min(1),
  sessionId: z.string().min(1),
  tenantId: z.string().min(1),
  channel: z.string().min(1),
  message: z.string().min(1),
  metadata: z.record(z.unknown()).default({})
});

export type IncomingMessage = z.infer<typeof incomingMessageSchema>;
