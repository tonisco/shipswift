import { afterAll, describe, expect, it } from "vitest"

import { getHealthStatus, getReadinessStatus, sayHello } from "@/server/composition/system"
import { createWorkerRuntime } from "@/server/composition/worker"
import { getServerEnv } from "@/server/config/env"
import { closePgPool } from "@/server/infrastructure/db"
import { disconnectPrismaClient, getPrismaClient } from "@/server/infrastructure/prisma"

afterAll(async () => {
  await disconnectPrismaClient()
  await closePgPool()
})

describe("system composition integration", () => {
  it("loads validated server configuration with defaults", () => {
    const env = getServerEnv()
    expect(env.APP_URL).toMatch(/^https?:\/\//)
    expect(env.EMAIL_PROVIDER).toBe("resend")
  })

  it("resolves health status and dummy hello slice via composition root", () => {
    const health = getHealthStatus()
    expect(health.status).toBe("ok")
    expect(Date.parse(health.timestamp)).not.toBeNaN()

    const greeting = sayHello("Integration")
    expect(greeting.message).toBe("Hello, Integration!")
  })

  it("reports readiness consistently with database availability", async () => {
    const readiness = await getReadinessStatus()
    expect(["connected", "disconnected"]).toContain(readiness.database)
    expect(readiness.ready).toBe(readiness.database === "connected")
  })

  it("stores/retrieves Prisma records and processes an outbox test job via worker runtime when DB is available", async () => {
    const env = getServerEnv()
    const readiness = await getReadinessStatus()
    if (!env.DATABASE_URL || !readiness.ready) {
      return
    }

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

      let processed = false
      for (let attempt = 0; attempt < 25; attempt += 1) {
        const current = await prisma.outboxEvent.findUnique({ where: { id: outbox.id } })
        if (current?.status === "processed" && current.processedAt !== null) {
          processed = true
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 200))
      }

      expect(processed).toBe(true)
    } finally {
      await runtime.stop()
      await prisma.outboxEvent.delete({ where: { id: outbox.id } }).catch(() => undefined)
      await prisma.auditEvent.delete({ where: { id: audit.id } }).catch(() => undefined)
    }
  })
})
