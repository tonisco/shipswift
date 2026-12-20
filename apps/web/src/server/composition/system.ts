import "server-only"

import { getServerEnv } from "@/server/config/env"
import { checkDatabaseConnection } from "@/server/infrastructure/db"
import { createErrorReporter } from "@/server/infrastructure/error-reporter"
import { getHello } from "@/server/modules/hello/application/get-hello"
import type { Greeting } from "@/server/modules/hello/domain/greeting"
import { systemGreetingClock } from "@/server/modules/hello/infrastructure/system-greeting-clock"

export interface HealthStatus {
  readonly status: "ok"
  readonly timestamp: string
}

export interface ReadinessStatus {
  readonly ready: boolean
  readonly database: "connected" | "disconnected"
  readonly timestamp: string
}

/**
 * Composition-root entry point for the dummy hello slice.
 */
export function sayHello(name?: string): Greeting {
  return getHello(systemGreetingClock, name)
}

/**
 * Returns process liveness metadata without making external network or DB calls.
 */
export function getHealthStatus(): HealthStatus {
  getServerEnv()
  return {
    status: "ok",
    timestamp: systemGreetingClock.nowIso(),
  }
}

/**
 * Verifies PostgreSQL connectivity for readiness probes.
 */
export async function getReadinessStatus(): Promise<ReadinessStatus> {
  getServerEnv()
  const connected = await checkDatabaseConnection()
  return {
    ready: connected,
    database: connected ? "connected" : "disconnected",
    timestamp: systemGreetingClock.nowIso(),
  }
}

const errorReporter = createErrorReporter()

export function reportSystemError(message: string, requestId: string, error: unknown): void {
  errorReporter.captureException({
    message,
    operation: "system",
    requestId,
    error,
  })
}
