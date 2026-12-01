import { PgBoss } from "pg-boss"
import { afterAll, describe, expect, it } from "vitest"

import { getHealthStatus, getReadinessStatus, sayHello } from "@/server/composition/system"
import { createWorkerRuntime } from "@/server/composition/worker"
import { getServerEnv } from "@/server/config/env"
import { closePgPool, getPgPool } from "@/server/infrastructure/db"
import { PgBossQueueAdapter } from "@/server/infrastructure/pg-boss-queue"
import { PgOutboxStore } from "@/server/infrastructure/pg-outbox-store"
import { disconnectPrismaClient, getPrismaClient } from "@/server/infrastructure/prisma"
import { dispatchPendingOutboxEvents, WORKER_QUEUES } from "@/server/jobs/outbox"
import {
  DEFAULT_MAX_OUTBOX_ATTEMPTS,
  type JobPublisher,
  type OutboxStore,
} from "@/server/jobs/ports"

afterAll(async () => {
  await disconnectPrismaClient()
  await closePgPool()
})

describe("system composition integration", () => {
  it("loads validated server configuration with defaults", () => {
    const env = getServerEnv()
    expect(env.APP_URL).toMatch(/^https?:\/\//)
    expect(["resend", "console"]).toContain(env.EMAIL_PROVIDER)
  })

  it("resolves health status and dummy hello slice via composition root", () => {
    const health = getHealthStatus()
    expect(health.status).toBe("ok")
    expect(Date.parse(health.timestamp)).not.toBeNaN()

    const greeting = sayHello("Integration")
    expect(greeting.message).toBe("Hello, Integration!")
  })

  it("requires PostgreSQL readiness in integration runs", async () => {
    const env = getServerEnv()
    expect(env.DATABASE_URL).toBeTruthy()

    const readiness = await getReadinessStatus()
    expect(readiness.ready).toBe(true)
    expect(readiness.database).toBe("connected")
  })

  it("releases failed publish claims in PostgreSQL so subsequent dispatch reclaims them", async () => {
    const env = getServerEnv()
    expect(env.DATABASE_URL).toBeTruthy()

    const prisma = getPrismaClient()
    const outboxA = await prisma.outboxEvent.create({
      data: {
        eventType: "system.r0_publish_failure_test",
        aggregateType: "system",
        aggregateId: "failure-a",
        payload: { seq: 1 },
      },
    })
    const outboxB = await prisma.outboxEvent.create({
      data: {
        eventType: "system.r0_publish_failure_test",
        aggregateType: "system",
        aggregateId: "failure-b",
        payload: { seq: 2 },
      },
    })

    const store = new PgOutboxStore()
    const failingPublisher: JobPublisher = {
      async publish() {
        throw new Error("Simulated publish failure")
      },
    }

    try {
      await expect(dispatchPendingOutboxEvents(store, failingPublisher)).rejects.toThrow(
        "Simulated publish failure",
      )

      const afterFailureA = await prisma.outboxEvent.findUnique({ where: { id: outboxA.id } })
      const afterFailureB = await prisma.outboxEvent.findUnique({ where: { id: outboxB.id } })
      expect(afterFailureA?.status).toBe("pending")
      expect(afterFailureA?.lastError).toBe("Simulated publish failure")
      expect(afterFailureB?.status).toBe("pending")

      const reclaimed = await store.claimPending(25)
      const reclaimedIds = reclaimed.map((row) => row.id)
      expect(reclaimedIds).toContain(outboxA.id)
      expect(reclaimedIds).toContain(outboxB.id)
    } finally {
      await prisma.outboxEvent
        .deleteMany({ where: { id: { in: [outboxA.id, outboxB.id] } } })
        .catch(() => undefined)
    }
  })

  it("deduplicates queued pg-boss jobs via exclusive policy when an expired claim is re-dispatched", async () => {
    const env = getServerEnv()
    expect(env.DATABASE_URL).toBeTruthy()

    const prisma = getPrismaClient()
    const pool = getPgPool()
    expect(pool).not.toBeNull()

    const outbox = await prisma.outboxEvent.create({
      data: {
        eventType: "system.r0_dedup_test",
        aggregateType: "system",
        aggregateId: "dedup-1",
        payload: { test: true },
      },
    })

    const store = new PgOutboxStore()
    const queue = new PgBossQueueAdapter(env.DATABASE_URL!)

    try {
      await queue.start()
      await queue.ensureQueue(WORKER_QUEUES.OUTBOX_DISPATCH)

      const firstDispatch = await dispatchPendingOutboxEvents(store, queue)
      expect(firstDispatch).toBeGreaterThanOrEqual(1)

      // Simulate the 5-minute claim lease expiring while the first job is still queued.
      await pool!.query(
        `UPDATE outbox_events SET available_at = NOW() - INTERVAL '1 second' WHERE id = $1`,
        [outbox.id],
      )

      const secondDispatch = await dispatchPendingOutboxEvents(store, queue)
      expect(secondDispatch).toBe(0)

      const jobCountResult = await pool!.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM pgboss.job WHERE name = $1 AND singleton_key = $2`,
        [WORKER_QUEUES.OUTBOX_DISPATCH, outbox.id],
      )
      expect(jobCountResult.rows[0]?.count).toBe(1)
    } finally {
      await pool!
        .query(`DELETE FROM pgboss.job WHERE name = $1 AND singleton_key = $2`, [
          WORKER_QUEUES.OUTBOX_DISPATCH,
          outbox.id,
        ])
        .catch(() => undefined)
      await queue.stop().catch(() => undefined)
      await prisma.outboxEvent.delete({ where: { id: outbox.id } }).catch(() => undefined)
    }
  })

  it("fails waitUntilDrained when a worker job throws during processing", async () => {
    const env = getServerEnv()
    expect(env.DATABASE_URL).toBeTruthy()

    const prisma = getPrismaClient()
    const outbox = await prisma.outboxEvent.create({
      data: {
        eventType: "system.r0_worker_fail_test",
        aggregateType: "system",
        aggregateId: "fail-1",
        payload: { shouldFail: true },
      },
    })

    const pgStore = new PgOutboxStore()
    const failingStore: OutboxStore = {
      claimPending: (limit) => pgStore.claimPending(limit),
      releaseClaim: (id, msg) => pgStore.releaseClaim(id, msg),
      markFailed: (id, msg) => pgStore.markFailed(id, msg),
      countActive: () => pgStore.countActive(),
      countFailed: () => pgStore.countFailed(),
      async markProcessed() {
        throw new Error("Simulated worker processing failure")
      },
    }

    const runtime = createWorkerRuntime({ outboxStore: failingStore })
    try {
      await runtime.start()
      await runtime.dispatchPending()
      await expect(runtime.waitUntilDrained(5000)).rejects.toThrow("failed")

      const current = await prisma.outboxEvent.findUnique({ where: { id: outbox.id } })
      expect(current?.status).toBe("failed")
      expect(current?.lastError).toBe("Simulated worker processing failure")
    } finally {
      await runtime.stop().catch(() => undefined)
      await getPgPool()
        ?.query(`DELETE FROM pgboss.job WHERE name = $1 AND singleton_key = $2`, [
          WORKER_QUEUES.OUTBOX_DISPATCH,
          outbox.id,
        ])
        .catch(() => undefined)
      await prisma.outboxEvent.delete({ where: { id: outbox.id } }).catch(() => undefined)
    }
  })

  it("stores/retrieves Prisma records and processes an outbox test job via worker runtime", async () => {
    const env = getServerEnv()
    expect(env.DATABASE_URL).toBeTruthy()

    const readiness = await getReadinessStatus()
    expect(readiness.ready).toBe(true)

    const prisma = getPrismaClient()
    const audit = await prisma.auditEvent.create({
      data: {
        action: "system.r0_integration_test",
        resourceType: "system",
        resourceId: "test-record",
        metadata: { source: "vitest" },
      },
    })

    const outbox = await prisma.outboxEvent.create({
      data: {
        eventType: "system.r0_test_job",
        aggregateType: "system",
        aggregateId: audit.id,
        payload: { auditId: audit.id },
      },
    })

    const runtime = createWorkerRuntime()
    try {
      await runtime.start()
      const dispatched = await runtime.dispatchPending()
      expect(dispatched).toBeGreaterThanOrEqual(1)

      await runtime.waitUntilDrained()

      const current = await prisma.outboxEvent.findUnique({ where: { id: outbox.id } })
      expect(current?.status).toBe("processed")
      expect(current?.processedAt).not.toBeNull()
    } finally {
      await runtime.stop()
      await prisma.outboxEvent.delete({ where: { id: outbox.id } }).catch(() => undefined)
      await prisma.auditEvent.delete({ where: { id: audit.id } }).catch(() => undefined)
    }
  }, 15_000)

  it("preserves waiting jobs when upgrading an existing non-exclusive pg-boss queue", async () => {
    const env = getServerEnv()
    expect(env.DATABASE_URL).toBeTruthy()

    const queueName = `shipswift.r0_upgrade_${Date.now()}`
    const rawBoss = new PgBoss(env.DATABASE_URL!)
    const adapter = new PgBossQueueAdapter(env.DATABASE_URL!)

    try {
      await rawBoss.start()
      await rawBoss.createQueue(queueName, { policy: "standard", retryLimit: 2 })
      const firstId = await rawBoss.send(queueName, { step: 1 }, { singletonKey: "first" })
      await adapter.start()
      const [, concurrentId] = await Promise.all([
        adapter.ensureQueue(queueName),
        rawBoss.send(queueName, { step: 2 }, { singletonKey: "second" }),
      ])
      const newId = await adapter.publish(queueName, { step: 3 }, { singletonKey: "third" })
      expect(await adapter.publish(queueName, { step: 1 }, { singletonKey: "first" })).toBeNull()
      expect(await adapter.publish(queueName, { step: 3 }, { singletonKey: "third" })).toBeNull()

      const acceptedIds = [firstId, concurrentId, newId]
      expect(acceptedIds).not.toContain(null)
      const delivered: string[] = []
      await adapter.subscribe(queueName, async (jobs) => {
        delivered.push(...jobs.map((job) => job.id))
      })
      await expect
        .poll(() => delivered.toSorted(), { timeout: 4500 })
        .toEqual(acceptedIds.toSorted())
    } finally {
      await adapter.stop()
      await rawBoss.deleteQueue(queueName)
      await rawBoss.deleteQueue(`${queueName}.exclusive`)
      await rawBoss.stop()
    }
  })

  it("retries failed outbox events automatically on subsequent runs up to the max attempt bound", async () => {
    const env = getServerEnv()
    expect(env.DATABASE_URL).toBeTruthy()

    const prisma = getPrismaClient()
    const retryable = await prisma.outboxEvent.create({
      data: {
        eventType: "system.r0_retry_test",
        aggregateType: "system",
        aggregateId: "retry-1",
        payload: { retry: true },
      },
    })
    const exhausted = await prisma.outboxEvent.create({
      data: {
        eventType: "system.r0_retry_exhausted_test",
        aggregateType: "system",
        aggregateId: "retry-exhausted",
        status: "failed",
        attempts: DEFAULT_MAX_OUTBOX_ATTEMPTS,
        failedAttempts: DEFAULT_MAX_OUTBOX_ATTEMPTS,
        lastError: "Exhausted attempts",
        payload: { exhausted: true },
      },
    })

    const pgStore = new PgOutboxStore()
    const failingStore: OutboxStore = {
      claimPending: (limit, maxAttempts) => pgStore.claimPending(limit, maxAttempts),
      releaseClaim: (id, msg) => pgStore.releaseClaim(id, msg),
      markFailed: (id, msg) => pgStore.markFailed(id, msg),
      countActive: () => pgStore.countActive(),
      countFailed: () => pgStore.countFailed(),
      async markProcessed() {
        throw new Error("Transient failure")
      },
    }

    try {
      // Reclaim an unexecuted job often enough to exhaust the old dispatch-based limit.
      for (let claim = 0; claim < DEFAULT_MAX_OUTBOX_ATTEMPTS; claim++) {
        await pgStore.claimPending(25)
        await getPgPool()!.query("UPDATE outbox_events SET available_at = NOW() WHERE id = $1", [
          retryable.id,
        ])
      }
      const firstRun = createWorkerRuntime({ outboxStore: failingStore })
      try {
        await firstRun.start()
        await firstRun.dispatchPending()
        await expect(firstRun.waitUntilDrained(5000)).rejects.toThrow("failed")
      } finally {
        await firstRun.stop().catch(() => undefined)
      }

      const afterFirstFail = await prisma.outboxEvent.findUnique({ where: { id: retryable.id } })
      expect(afterFirstFail?.status).toBe("failed")
      expect(afterFirstFail?.failedAttempts).toBe(1)

      // Remove the exhausted row temporarily only after checking claimPending ignores it.
      const claimedBeforeRetry = await pgStore.claimPending(25)
      expect(claimedBeforeRetry.map((row) => row.id)).not.toContain(exhausted.id)
      expect(claimedBeforeRetry.map((row) => row.id)).toContain(retryable.id)

      await prisma.outboxEvent.delete({ where: { id: exhausted.id } })
      await pgStore.releaseClaim(retryable.id)
      await getPgPool()?.query(`UPDATE outbox_events SET status = 'failed' WHERE id = $1`, [
        retryable.id,
      ])

      const recoveryRun = createWorkerRuntime()
      try {
        await recoveryRun.start()
        const dispatched = await recoveryRun.dispatchPending()
        expect(dispatched).toBeGreaterThanOrEqual(1)
        await recoveryRun.waitUntilDrained()

        const recovered = await prisma.outboxEvent.findUnique({ where: { id: retryable.id } })
        expect(recovered?.status).toBe("processed")
        expect(recovered?.processedAt).not.toBeNull()
      } finally {
        await recoveryRun.stop().catch(() => undefined)
      }
    } finally {
      await getPgPool()
        ?.query(`DELETE FROM pgboss.job WHERE name = $1 AND singleton_key = $2`, [
          WORKER_QUEUES.OUTBOX_DISPATCH,
          retryable.id,
        ])
        .catch(() => undefined)
      await prisma.outboxEvent
        .deleteMany({
          where: { id: { in: [retryable.id, exhausted.id] } },
        })
        .catch(() => undefined)
    }
  }, 15_000)
})
