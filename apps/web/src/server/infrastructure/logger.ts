import "server-only"

export interface LogContext {
  readonly operation?: string
  readonly requestId?: string
  readonly [key: string]: unknown
}

/**
 * Emits a structured JSON log line to stderr/stdout without exposing secrets.
 */
export function logWarn(message: string, context: LogContext = {}): void {
  console.warn(
    JSON.stringify({ level: "warn", message, ...context, timestamp: new Date().toISOString() }),
  )
}

export function logError(message: string, context: LogContext = {}): void {
  console.error(
    JSON.stringify({ level: "error", message, ...context, timestamp: new Date().toISOString() }),
  )
}
