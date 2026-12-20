import { randomUUID } from "node:crypto"

import { getServerEnv } from "../config/env"
import { logError } from "./logger"

export interface ErrorReporter {
  captureException(input: {
    readonly message: string
    readonly operation: string
    readonly requestId?: string
    readonly error: unknown
    readonly extra?: Record<string, unknown>
  }): void
}

const TOKEN_URL_REGEX = /((?:^|[?&\s])(?:token|secret|key|code|signature|sig)=)([^&\s]+)/gi
const BEARER_REGEX = /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi
const SECRET_PREFIX_REGEX = /\b(whsec|sk|pk|re|rk|flwsec|FLWSECK)_[A-Za-z0-9_\-]{6,}/gi

export function redactSensitiveErrorText(input: string): string {
  return input
    .replace(TOKEN_URL_REGEX, "$1[REDACTED]")
    .replace(BEARER_REGEX, "$1[REDACTED]")
    .replace(SECRET_PREFIX_REGEX, "$1_[REDACTED]")
    .slice(0, 1000)
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return redactSensitiveErrorText(error.message)
  }
  if (typeof error === "string") {
    return redactSensitiveErrorText(error)
  }
  return "Unknown error"
}

function sendSentryEnvelope(dsn: string, payload: Record<string, unknown>): void {
  try {
    const url = new URL(dsn)
    const projectId = url.pathname.replace(/^\/+/, "").split("/").pop()
    const publicKey = url.username
    if (!projectId || !publicKey) return
    const endpoint = `${url.protocol}//${url.host}/api/${projectId}/envelope/`
    const eventId = randomUUID().replaceAll("-", "")
    const sentAt = new Date().toISOString()
    const header = JSON.stringify({ event_id: eventId, sent_at: sentAt })
    const itemHeader = JSON.stringify({ type: "event" })
    const itemBody = JSON.stringify({
      event_id: eventId,
      timestamp: sentAt,
      platform: "node",
      level: "error",
      logger: "shipswift",
      ...payload,
    })
    void fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=shipswift/1.0`,
      },
      body: `${header}\n${itemHeader}\n${itemBody}`,
    }).catch(() => {
      // Never cascade logging failures into application handlers.
    })
  } catch {
    // Ignore malformed DSN errors here; parseServerEnv validates SENTRY_DSN URL shape.
  }
}

export function createErrorReporter(): ErrorReporter {
  return {
    captureException(input) {
      const redactedMessage = formatErrorMessage(input.error)
      const environment = process.env.NODE_ENV ?? "development"
      logError(input.message, {
        operation: input.operation,
        ...(input.requestId ? { requestId: input.requestId } : {}),
        error: redactedMessage,
      })

      let dsn: string | undefined
      try {
        dsn = getServerEnv().SENTRY_DSN
      } catch {
        dsn = process.env.SENTRY_DSN || undefined
      }

      if (dsn) {
        sendSentryEnvelope(dsn, {
          environment,
          message: input.message,
          tags: {
            operation: input.operation,
            ...(input.requestId ? { requestId: input.requestId } : {}),
          },
          exception: {
            values: [
              {
                type: input.error instanceof Error ? input.error.name : "Error",
                value: redactedMessage,
              },
            ],
          },
          extra: input.extra ?? {},
        })
      }
    },
  }
}
