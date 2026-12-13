import path from "node:path"

import dotenv from "dotenv"

import { createWorkerRuntime } from "../src/server/composition/worker"

dotenv.config({ path: path.resolve(process.cwd(), ".env"), quiet: true })
dotenv.config({ path: path.resolve(process.cwd(), "../../.env"), quiet: true })

async function startWorker(): Promise<void> {
  const runOnce = process.argv.includes("--once")
  const runtime = createWorkerRuntime()

  await runtime.start()
  const openedExceptions = await runtime.sweepOverdueConfirmations()
  const reconciliation = await runtime.reconcilePayments()
  const dispatched = await runtime.dispatchPending()
  runtime.logWarn("ShipSwift background worker started", {
    runOnce,
    reconciliation,
    dispatched,
    openedExceptions,
  })

  if (runOnce) {
    try {
      await runtime.waitUntilDrained()
      runtime.logWarn("ShipSwift one-shot worker drained outbox", { dispatched, openedExceptions })
    } finally {
      await runtime.stop()
    }
    return
  }

  let inFlight: Promise<void> | undefined
  const reconciliationTimer = setInterval(() => {
    if (inFlight) return
    inFlight = runtime
      .reconcilePayments()
      .then(() => {})
      .catch(() => {
        runtime.logError("Payment reconciliation failed", {
          operation: "worker.reconcile_payments",
        })
      })
      .finally(() => {
        inFlight = undefined
      })
  }, 30000)

  const timer = setInterval(() => {
    void runtime.sweepOverdueConfirmations().catch((error: unknown) => {
      runtime.logError("Overdue confirmation sweep failed", {
        operation: "worker.sweep_overdue_confirmations",
        error: error instanceof Error ? error.message : "Unknown error",
      })
    })
    void runtime.dispatchPending().catch((error: unknown) => {
      runtime.logError("Outbox dispatch cycle failed", {
        operation: "worker.dispatch",
        error: error instanceof Error ? error.message : "Unknown error",
      })
    })
  }, 5000)

  const shutdown = async (signal: string) => {
    clearInterval(timer)
    clearInterval(reconciliationTimer)
    await inFlight
    runtime.logWarn("Stopping ShipSwift background worker", { signal })
    await runtime.stop()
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
  console.error(
    JSON.stringify({
      level: "error",
      message: "Worker failed to start",
      operation: "worker.start",
      error: error instanceof Error ? error.message : "Unknown error",
      timestamp: new Date().toISOString(),
    }),
  )
  process.exit(1)
})
