import { Worker } from "bullmq";
import { outboundMessageSchema, type OutboundMessage } from "../types/channel.js";
import type { OutboundMessageProcessor } from "./outbound-message-processor.js";

export class BullMqOutboundMessageWorker {
  private readonly worker: Worker<OutboundMessage>;

  public constructor(redisUrl: string, processor: OutboundMessageProcessor, queueName = "outbound-channel-messages") {
    this.worker = new Worker<OutboundMessage>(queueName, async (job) => {
      const message = outboundMessageSchema.parse(job.data);
      console.log("[OutboundWorker] processing job", { jobId: job.id, attemptsMade: job.attemptsMade, message });
      await processor.process(message);
    }, {
      connection: { url: redisUrl },
      concurrency: 5
    });

    this.worker.on("completed", (job) => {
      console.log("[OutboundWorker] job completed", { jobId: job.id, attemptsMade: job.attemptsMade, data: job.data });
    });

    this.worker.on("failed", (job, error) => {
      console.error("[OutboundWorker] job failed", {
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
