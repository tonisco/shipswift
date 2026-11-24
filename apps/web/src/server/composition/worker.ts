import { requireDatabaseUrl } from "../config/env"
import { closePgPool } from "../infrastructure/db"
import { logError, logWarn } from "../infrastructure/logger"
import { PgBossQueueAdapter } from "../infrastructure/pg-boss-queue"
import { PgOutboxStore } from "../infrastructure/pg-outbox-store"
import { dispatchPendingOutboxEvents, registerOutboxWorker } from "../jobs/outbox"

export interface WorkerRuntime {
  start(): Promise<void>
  dispatchPending(): Promise<number>
  stop(): Promise<void>
  logWarn: typeof logWarn
  logError: typeof logError
}

/**
 * Worker composition root wiring concrete queue/outbox adapters into job orchestration.
 */
export function createWorkerRuntime(): WorkerRuntime {
  const connectionString = requireDatabaseUrl()
  const queue = new PgBossQueueAdapter(connectionString)
  const outboxStore = new PgOutboxStore()

  queue.onError((error: Error) => {
    logError("Queue adapter error", {
      operation: "worker.queue",
      error: error.message,
    })
  })

  return {
    async start(): Promise<void> {
      await queue.start()
      await registerOutboxWorker(queue, outboxStore, {
        warn: logWarn,
        error: logError,
      })
    },
    async dispatchPending(): Promise<number> {
      return dispatchPendingOutboxEvents(outboxStore, queue)
    },
    async stop(): Promise<void> {
      await queue.stop()
      await closePgPool()
    },
    logWarn,
    logError,
  }
}
