import { afterAll, describe, expect, it } from "vitest"

import { getHealthStatus, getReadinessStatus, sayHello } from "@/server/composition/system"
import { getServerEnv } from "@/server/config/env"
import { closePgPool } from "@/server/infrastructure/db"

afterAll(async () => {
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
})
