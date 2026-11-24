import { PgBoss } from "pg-boss"

import type { JobMessage, JobPublisher, JobPublishOptions, JobWorker } from "../jobs/ports"

/**
 * PostgreSQL-backed pg-boss adapter implementing JobPublisher and JobWorker ports.
 */
export class PgBossQueueAdapter implements JobPublisher, JobWorker {
  private readonly boss: PgBoss

  constructor(connectionString: string) {
    this.boss = new PgBoss(connectionString)
  }

  onError(listener: (error: Error) => void): void {
    this.boss.on("error", listener)
  }

  async start(): Promise<void> {
    await this.boss.start()
  }

  async stop(): Promise<void> {
    await this.boss.stop()
  }

  async ensureQueue(queue: string): Promise<void> {
    await this.boss.createQueue(queue)
  }

  async publish<TData extends object>(
    queue: string,
    payload: TData,
    options?: JobPublishOptions,
  ): Promise<string | null> {
    return this.boss.send(queue, payload, options)
  }

  async subscribe<TData>(
    queue: string,
    handler: (jobs: readonly JobMessage<TData>[]) => Promise<void>,
  ): Promise<void> {
    await this.boss.work<TData>(queue, async (jobs) => {
      await handler(jobs.map((job) => ({ id: job.id, data: job.data })))
    })
  }
}
