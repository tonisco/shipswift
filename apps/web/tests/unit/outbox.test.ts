import { describe, expect, it } from "vitest"

import {
  dispatchPendingOutboxEvents,
  registerOutboxWorker,
  WORKER_QUEUES,
} from "@/server/jobs/outbox"
import {
  computeOutboxRetryDelaySeconds,
  DEFAULT_MAX_DISPATCH_ATTEMPTS,
  type JobLogger,
  type JobMessage,
  type JobPublisher,
  type JobWorker,
  type OutboxRecord,
  type OutboxStore,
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
      async releaseClaim() {},
      async markProcessed(eventId: string) {
        processedIds.push(eventId)
      },
      async markFailed(eventId: string) {
        failedIds.push(eventId)
      },
      async countActive() {
        return 0
      },
      async countFailed() {
        return 0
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

  it("releases failed and remaining unpublished claims when publish fails so retries reclaim them", async () => {
    const state = new Map<string, { status: "pending" | "dispatched"; lastError?: string }>([
      ["evt-1", { status: "pending" }],
      ["evt-2", { status: "pending" }],
    ])
    const records: OutboxRecord[] = [
      {
        id: "evt-1",
        eventType: "quote.requested",
        aggregateType: "quote",
        aggregateId: "q-1",
        payload: {},
      },
      {
        id: "evt-2",
        eventType: "quote.requested",
        aggregateType: "quote",
        aggregateId: "q-2",
        payload: {},
      },
    ]

    const store: OutboxStore = {
      async claimPending(limit) {
        const claimed: OutboxRecord[] = []
        for (const record of records) {
          const entry = state.get(record.id)
          if (entry?.status === "pending" && claimed.length < limit) {
            entry.status = "dispatched"
            claimed.push(record)
          }
        }
        return claimed
      },
      async releaseClaim(eventId, errorMessage) {
        const entry = state.get(eventId)
        if (entry) {
          entry.status = "pending"
          if (errorMessage) {
            entry.lastError = errorMessage
          }
        }
      },
      async markProcessed() {},
      async markFailed() {},
      async countActive() {
        return [...state.values()].length
      },
      async countFailed() {
        return 0
      },
    }

    let shouldFail = true
    const publishedIds: string[] = []
    const flakyPublisher: JobPublisher = {
      async publish(_queue, payload) {
        if (shouldFail) {
          throw new Error("Queue unavailable")
        }
        publishedIds.push((payload as { eventId: string }).eventId)
        return "job-ok"
      },
    }

    await expect(dispatchPendingOutboxEvents(store, flakyPublisher)).rejects.toThrow(
      "Queue unavailable",
    )
    expect(state.get("evt-1")).toEqual({ status: "pending", lastError: "Queue unavailable" })
    expect(state.get("evt-2")).toEqual({ status: "pending" })

    shouldFail = false
    const retried = await dispatchPendingOutboxEvents(store, flakyPublisher)
    expect(retried).toBe(2)
    expect(publishedIds).toEqual(["evt-1", "evt-2"])
  })

  it("marks failed and notifies onJobFailed when worker job processing throws", async () => {
    const failedCalls: Array<{ eventId?: string; message: string }> = []
    const markedFailed: Array<{ eventId: string; message: string }> = []
    let subscribedHandler: ((jobs: readonly JobMessage<unknown>[]) => Promise<void>) | undefined

    const store: OutboxStore = {
      async claimPending() {
        return []
      },
      async releaseClaim() {},
      async markProcessed() {
        throw new Error("Simulated handler boom")
      },
      async markFailed(eventId, errorMessage) {
        markedFailed.push({ eventId, message: errorMessage })
      },
      async countActive() {
        return 0
      },
      async countFailed() {
        return markedFailed.length
      },
    }

    const worker: JobWorker = {
      async ensureQueue() {},
      async subscribe(_queue, handler) {
        subscribedHandler = handler as (jobs: readonly JobMessage<unknown>[]) => Promise<void>
      },
    }

    await registerOutboxWorker(
      worker,
      store,
      { warn() {}, error() {} },
      {
        onJobFailed(eventId, message) {
          failedCalls.push({ eventId, message })
        },
      },
    )

    await expect(
      subscribedHandler?.([{ id: "job-1", data: { eventId: "evt-fail", eventType: "test" } }]),
    ).rejects.toThrow("Simulated handler boom")

    expect(failedCalls).toEqual([{ eventId: "evt-fail", message: "Simulated handler boom" }])
    expect(markedFailed).toEqual([{ eventId: "evt-fail", message: "Simulated handler boom" }])
  })

  it("computes bounded exponential retry delays for failed outbox dispatches", () => {
    expect(DEFAULT_MAX_DISPATCH_ATTEMPTS).toBe(15)
    expect(computeOutboxRetryDelaySeconds(1)).toBe(30)
    expect(computeOutboxRetryDelaySeconds(2)).toBe(60)
    expect(computeOutboxRetryDelaySeconds(3)).toBe(120)
    expect(computeOutboxRetryDelaySeconds(20)).toBe(1920)
    expect(computeOutboxRetryDelaySeconds(5, { disableBackoff: true })).toBe(0)
  })
})
