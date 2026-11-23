import type { PgBoss } from "pg-boss"

import { logWarn } from "../infrastructure/logger"

export const WORKER_QUEUES = {
  OUTBOX_DISPATCH: "shipswift.outbox.dispatch",
} as const

export interface OutboxJobPayload {
  readonly eventId: string
  readonly eventType: string
}

/**
 * Registers R0 background job handlers on pg-boss.
 * Domain outbox handlers will be attached here starting in R1.
 */
export async function registerWorkerQueues(boss: PgBoss): Promise<void> {
  await boss.work<OutboxJobPayload>(WORKER_QUEUES.OUTBOX_DISPATCH, async (jobs) => {
    for (const job of jobs) {
      logWarn("Processed placeholder outbox job", {
        operation: WORKER_QUEUES.OUTBOX_DISPATCH,
        jobId: job.id,
        eventId: job.data?.eventId,
      })
    }
  })
}
