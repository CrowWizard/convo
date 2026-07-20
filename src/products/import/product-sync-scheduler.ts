import { and, eq, lte } from "drizzle-orm";
import type { AppDatabase } from "../../db/drizzle.js";
import { productImportJobs, productImportSources } from "../../db/schema/index.js";
import type { ProductImportJobQueue } from "./product-import-queue.js";

export class ProductSyncScheduler {
  private timer: NodeJS.Timeout | undefined;

  public constructor(private readonly db: AppDatabase, private readonly queue: ProductImportJobQueue) {}

  public start(): void {
    this.timer = setInterval(() => { void this.runOnce(); }, 60_000);
    this.timer.unref();
    void this.runOnce();
  }

  public stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
  }

  private async runOnce(): Promise<void> {
    const now = new Date();
    const due = await this.db.select().from(productImportSources).where(and(
      eq(productImportSources.status, "active"),
      lte(productImportSources.nextSyncAt, now)
    ));
    for (const source of due) {
      const jobRows = await this.db.insert(productImportJobs).values({
        tenantId: source.tenantId,
        sourceId: source.id,
        kind: source.kind,
        status: "pending",
        input: { kind: source.kind, name: source.name, url: source.url, config: source.config }
      }).returning();
      const job = jobRows[0];
      if (job === undefined) continue;
      await this.db.update(productImportSources).set({
        lastJobId: job.id,
        nextSyncAt: source.syncIntervalMinutes === null ? null : new Date(now.getTime() + source.syncIntervalMinutes * 60_000),
        updatedAt: now
      }).where(eq(productImportSources.id, source.id));
      await this.queue.enqueue(job.id);
    }
  }
}
