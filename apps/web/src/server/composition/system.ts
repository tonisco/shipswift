import "server-only"

import { getServerEnv } from "@/server/config/env"
import { logError } from "@/server/infrastructure/logger"
import { getHello } from "@/server/modules/hello/application/get-hello"
import type { Greeting } from "@/server/modules/hello/domain/greeting"
import { systemGreetingClock } from "@/server/modules/hello/infrastructure/system-greeting-clock"

export interface HealthStatus {
  readonly status: "ok"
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

export function reportSystemError(message: string, requestId: string, error: unknown): void {
  logError(message, {
    operation: "system",
    requestId,
    error: error instanceof Error ? error.message : "Unknown error",
  })
}
