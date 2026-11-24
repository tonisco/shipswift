import { describe, expect, it } from "vitest"

import {
  dispatchPendingOutboxEvents,
  registerOutboxWorker,
  WORKER_QUEUES,
} from "@/server/jobs/outbox"
import type {
  JobLogger,
  JobMessage,
  JobPublisher,
  JobWorker,
  OutboxRecord,
  OutboxStore,
} from "@/server/jobs/ports"

describe("outbox orchestration with fake ports", () => {
  it("claims pending records, publishes with singletonKey, and marks processed", async () => {
    const processedIds: string[] = []
    const failedIds: string[] = []
    const published: Array<{ queue: string; payload: unknown; singletonKey?: string }> = []
    const handlers = new Map<string, (jobs: readonly JobMessage<unknown>[]) => Promise<void>>()

    const fakeStore: OutboxStore = {
      async claimPending() {
        return [
          {
            id: "evt-1",
            eventType: "quote.requested",
            aggregateType: "quote",
            aggregateId: "q-1",
            payload: { cartons: 10 },
          } satisfies OutboxRecord,
        ]
      },
      async markProcessed(eventId: string) {
        processedIds.push(eventId)
      },
      async markFailed(eventId: string) {
        failedIds.push(eventId)
      },
    }

    const fakePublisher: JobPublisher = {
      async publish(queue, payload, options) {
        published.push({ queue, payload, singletonKey: options?.singletonKey })
        return "job-1"
      },
    }

    const fakeWorker: JobWorker = {
      async ensureQueue() {},
      async subscribe(queue, handler) {
        handlers.set(queue, handler as (jobs: readonly JobMessage<unknown>[]) => Promise<void>)
      },
    }

    const silentLogger: JobLogger = {
      warn() {},
      error() {},
    }

    const count = await dispatchPendingOutboxEvents(fakeStore, fakePublisher)
    expect(count).toBe(1)
    expect(published).toHaveLength(1)
    expect(published[0]?.queue).toBe(WORKER_QUEUES.OUTBOX_DISPATCH)
    expect(published[0]?.singletonKey).toBe("evt-1")

    await registerOutboxWorker(fakeWorker, fakeStore, silentLogger)
    const handler = handlers.get(WORKER_QUEUES.OUTBOX_DISPATCH)
    expect(handler).toBeDefined()

    await handler?.([{ id: "job-1", data: published[0]?.payload }])
    expect(processedIds).toEqual(["evt-1"])
    expect(failedIds).toEqual([])
  })
})
