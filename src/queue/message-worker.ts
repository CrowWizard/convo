import { Worker } from "bullmq";
import { normalizedIncomingMessageSchema, type NormalizedIncomingMessage } from "../types/channel.js";
import type { ChannelMessageProcessor } from "./message-processor.js";

export class BullMqChannelMessageWorker {
  private readonly worker: Worker<NormalizedIncomingMessage>;

  public constructor(redisUrl: string, processor: ChannelMessageProcessor, queueName = "incoming-channel-messages") {
    this.worker = new Worker<NormalizedIncomingMessage>(queueName, async (job) => {
      const message = normalizedIncomingMessageSchema.parse(job.data);
      console.log("[ChannelWorker] processing job", { jobId: job.id, attemptsMade: job.attemptsMade, message });
      return processor.process(message);
    }, {
      connection: { url: redisUrl },
      concurrency: 5
    });

    this.worker.on("completed", (job, result) => {
      console.log("[ChannelWorker] job completed", { jobId: job.id, attemptsMade: job.attemptsMade, result });
    });

    this.worker.on("failed", (job, error) => {
      console.error("[ChannelWorker] job failed", {
        jobId: job?.id,
        attemptsMade: job?.attemptsMade,
        failedReason: job?.failedReason,
        error: error.message,
        stack: error.stack,
        data: job?.data
      });
    });
  }

  public async close(): Promise<void> {
    await this.worker.close();
  }
}
