import { PgBoss } from "pg-boss"

import type { JobMessage, JobPublisher, JobPublishOptions, JobWorker } from "../jobs/ports"

export class PgBossQueueAdapter implements JobPublisher, JobWorker {
  private readonly boss: PgBoss
  private readonly publishQueues = new Map<string, string>()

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
    if (this.publishQueues.has(queue)) return

    const options = { policy: "exclusive", retryLimit: 0 } as const
    // createQueue is idempotent. Read the actual policy in case a legacy producer won creation.
    await this.boss.createQueue(queue, options)
    let destination = queue
    let existing = await this.boss.getQueue(queue)
    if (existing?.policy !== "exclusive") {
      // pg-boss policies are immutable. Keep accepting and draining legacy jobs under their original IDs.
      destination = `${queue}.exclusive`
      await this.boss.createQueue(destination, options)
      existing = await this.boss.getQueue(destination)
    }
    if (existing?.policy !== "exclusive") {
      throw new Error(`Queue "${destination}" must have the exclusive policy.`)
    }
    if (existing.retryLimit !== 0) {
      await this.boss.updateQueue(destination, { retryLimit: 0 })
    }
    this.publishQueues.set(queue, destination)
  }

  async publish<TData extends object>(
    queue: string,
    payload: TData,
    options?: JobPublishOptions,
  ): Promise<string | null> {
    await this.ensureQueue(queue)
    const destination = this.publishQueues.get(queue)!
    if (destination !== queue && options?.singletonKey) {
      // The lease may have expired while an older producer's job is still waiting or running.
      const { rows } = await this.boss
        .getDb()
        .executeSql(
          "SELECT 1 FROM pgboss.job WHERE name = $1 AND singleton_key = $2 AND state <= 'active' LIMIT 1",
          [queue, options.singletonKey],
        )
      if (rows.length > 0) return null
    }
    return this.boss.send(destination, payload, options)
  }

  async subscribe<TData>(
    queue: string,
    handler: (jobs: readonly JobMessage<TData>[]) => Promise<void>,
  ): Promise<void> {
    await this.ensureQueue(queue)
    const destination = this.publishQueues.get(queue)!
    const subscribeTo = (name: string) =>
      this.boss.work<TData>(name, { pollingIntervalSeconds: 0.5 }, (jobs) =>
        handler(jobs.map((job) => ({ id: job.id, data: job.data }))),
      )
    await subscribeTo(queue)
    if (destination !== queue) await subscribeTo(destination)
  }
}
