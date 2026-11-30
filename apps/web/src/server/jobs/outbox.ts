import type { JobLogger, JobPublisher, JobWorker, OutboxStore } from "./ports"

export const WORKER_QUEUES = {
  OUTBOX_DISPATCH: "shipswift.outbox.dispatch",
} as const

export interface OutboxJobPayload {
  readonly eventId: string
  readonly eventType: string
  readonly aggregateType?: string
  readonly aggregateId?: string
  readonly payload?: unknown
}

/**
 * Claims pending outbox records and publishes them via JobPublisher.
 * Any record whose publish fails (plus remaining unpublished batch rows) is immediately released back to pending.
 */
export async function dispatchPendingOutboxEvents(
  outboxStore: OutboxStore,
  publisher: JobPublisher,
  limit = 25,
): Promise<number> {
  const claimed = await outboxStore.claimPending(limit)
  let publishedCount = 0

  for (let index = 0; index < claimed.length; index += 1) {
    const record = claimed[index]
    if (!record) {
      continue
    }

    try {
      const jobId = await publisher.publish<OutboxJobPayload>(
        WORKER_QUEUES.OUTBOX_DISPATCH,
        {
          eventId: record.id,
          eventType: record.eventType,
          aggregateType: record.aggregateType,
          aggregateId: record.aggregateId,
          payload: record.payload,
        },
        { singletonKey: record.id },
      )
      if (jobId !== null) publishedCount += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown publish error"
      await outboxStore.releaseClaim(record.id, message).catch(() => undefined)
      for (let rest = index + 1; rest < claimed.length; rest += 1) {
        const remaining = claimed[rest]
        if (remaining) {
          await outboxStore.releaseClaim(remaining.id).catch(() => undefined)
        }
      }
      throw error
    }
  }

  return publishedCount
}

export interface OutboxWorkerOptions {
  readonly onJobFailed?: (eventId: string | undefined, errorMessage: string) => void
  readonly onProcessEvent?: (event: OutboxJobPayload) => Promise<void>
}

/**
 * Registers R0 outbox job handling against queue-agnostic JobWorker and OutboxStore ports.
 */
export async function registerOutboxWorker(
  worker: JobWorker,
  outboxStore: OutboxStore,
  logger: JobLogger,
  options: OutboxWorkerOptions = {},
): Promise<void> {
  await worker.ensureQueue(WORKER_QUEUES.OUTBOX_DISPATCH)

  await worker.subscribe<OutboxJobPayload>(WORKER_QUEUES.OUTBOX_DISPATCH, async (jobs) => {
    for (const job of jobs) {
      const eventId = job.data?.eventId
      try {
        if (options.onProcessEvent && job.data) {
          await options.onProcessEvent(job.data)
        }
        if (eventId) {
          await outboxStore.markProcessed(eventId)
        }
        logger.warn("Processed outbox job", {
          operation: WORKER_QUEUES.OUTBOX_DISPATCH,
          jobId: job.id,
          eventId,
          eventType: job.data?.eventType,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown worker error"
        if (eventId) {
          await outboxStore.markFailed(eventId, message).catch(() => undefined)
        }
        options.onJobFailed?.(eventId, message)
        logger.error("Failed outbox job", {
          operation: WORKER_QUEUES.OUTBOX_DISPATCH,
          jobId: job.id,
          eventId,
          error: message,
        })
        throw error
      }
    }
  })
}
