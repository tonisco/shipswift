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
 * Claims pending outbox records from any OutboxStore and publishes them via JobPublisher.
 */
export async function dispatchPendingOutboxEvents(
  outboxStore: OutboxStore,
  publisher: JobPublisher,
  limit = 25,
): Promise<number> {
  const claimed = await outboxStore.claimPending(limit)

  for (const record of claimed) {
    await publisher.publish<OutboxJobPayload>(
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
  }

  return claimed.length
}

/**
 * Registers R0 outbox job handling against queue-agnostic JobWorker and OutboxStore ports.
 */
export async function registerOutboxWorker(
  worker: JobWorker,
  outboxStore: OutboxStore,
  logger: JobLogger,
): Promise<void> {
  await worker.ensureQueue(WORKER_QUEUES.OUTBOX_DISPATCH)

  await worker.subscribe<OutboxJobPayload>(WORKER_QUEUES.OUTBOX_DISPATCH, async (jobs) => {
    for (const job of jobs) {
      const eventId = job.data?.eventId
      try {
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
