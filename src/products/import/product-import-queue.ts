import { Queue, Worker, type JobsOptions } from "bullmq";
import { z } from "zod";
import type { ProductImportProcessor } from "./product-import-processor.js";

export interface ProductImportJobQueue {
  enqueue(jobId: string): Promise<void>;
}

const productImportQueuePayloadSchema = z.object({ jobId: z.string().uuid() }).strict();
type ProductImportQueuePayload = z.infer<typeof productImportQueuePayloadSchema>;

export class BullMqProductImportQueue implements ProductImportJobQueue {
  private readonly queue: Queue<ProductImportQueuePayload>;

  public constructor(redisUrl: string, queueName = "product-import") {
    this.queue = new Queue<ProductImportQueuePayload>(queueName, { connection: { url: redisUrl } });
  }

  public async enqueue(jobId: string): Promise<void> {
    const payload = productImportQueuePayloadSchema.parse({ jobId });
    const options: JobsOptions = {
      jobId,
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: false
    };
    await this.queue.add("product-import", payload, options);
  }

  public async close(): Promise<void> {
    await this.queue.close();
  }
}

export class BullMqProductImportWorker {
  private readonly worker: Worker<ProductImportQueuePayload>;

  public constructor(redisUrl: string, processor: ProductImportProcessor, queueName = "product-import") {
    this.worker = new Worker<ProductImportQueuePayload>(queueName, async (job) => {
      const payload = productImportQueuePayloadSchema.parse(job.data);
      return processor.process(payload.jobId);
    }, {
      connection: { url: redisUrl },
      concurrency: 1
    });

    this.worker.on("failed", (job, error) => {
      console.error("[ProductImportWorker] job failed", { jobId: job?.id, error: error.message, stack: error.stack });
    });
  }

  public async close(): Promise<void> {
    await this.worker.close();
  }
}
