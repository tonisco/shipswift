import { PgBoss } from "pg-boss"

import { requireDatabaseUrl } from "../src/server/config/env"
import { logError, logWarn } from "../src/server/infrastructure/logger"
import { registerWorkerQueues } from "../src/server/jobs/outbox"

async function startWorker(): Promise<void> {
  const connectionString = requireDatabaseUrl()
  const boss = new PgBoss(connectionString)

  boss.on("error", (error: Error) => {
    logError("pg-boss worker error", {
      operation: "worker.boss",
      error: error.message,
    })
  })

  await boss.start()
  await registerWorkerQueues(boss)
  logWarn("ShipSwift background worker started")

  const shutdown = async (signal: string) => {
    logWarn("Stopping ShipSwift background worker", { signal })
    await boss.stop()
    process.exit(0)
  }

  process.on("SIGINT", () => {
    void shutdown("SIGINT")
  })
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM")
  })
}

startWorker().catch((error: unknown) => {
  logError("Worker failed to start", {
    operation: "worker.start",
    error: error instanceof Error ? error.message : "Unknown error",
  })
  process.exit(1)
})
