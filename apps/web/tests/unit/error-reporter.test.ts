import { afterEach, describe, expect, it, vi } from "vitest"

import { resetServerEnvCache } from "@/server/config/env"
import {
  createErrorReporter,
  redactSensitiveErrorText,
} from "@/server/infrastructure/error-reporter"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  resetServerEnvCache()
})

describe("server error reporter", () => {
  it("redacts sensitive tokens, bearer headers, and secret prefixes", () => {
    const raw =
      "Failed calling https://storage.example/put?token=abc123&sig=xyz987 with Authorization Bearer eyJhbGciOi.secret.sig using whsec_123456789 and FLWSECK_abcdef12345"
    const redacted = redactSensitiveErrorText(raw)

    expect(redacted).not.toContain("abc123")
    expect(redacted).not.toContain("xyz987")
    expect(redacted).not.toContain("eyJhbGciOi")
    expect(redacted).not.toContain("123456789")
    expect(redacted).not.toContain("abcdef12345")
    expect(redacted).toContain("token=[REDACTED]")
    expect(redacted).toContain("sig=[REDACTED]")
    expect(redacted).toContain("Bearer [REDACTED]")
    expect(redacted).toContain("whsec_[REDACTED]")
    expect(redacted).toContain("FLWSECK_[REDACTED]")
  })

  it("logs sanitized structured error without fetching when SENTRY_DSN is unset", () => {
    vi.stubEnv("SENTRY_DSN", "")
    resetServerEnvCache()
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const fetchMock = vi.spyOn(globalThis, "fetch")

    const reporter = createErrorReporter()
    reporter.captureException({
      message: "Unhandled API error",
      operation: "invoices.issue",
      requestId: "req-1",
      error: new Error("Failed token=topsecret999"),
    })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(String(errorSpy.mock.calls[0]?.[0] ?? "")).not.toContain("topsecret999")
    expect(String(errorSpy.mock.calls[0]?.[0] ?? "")).toContain("token=[REDACTED]")
  })

  it("posts a Sentry envelope to /api/<projectId>/envelope/ and ignores network failures", async () => {
    vi.stubEnv("SENTRY_DSN", "https://publicKey123@o12345.ingest.sentry.io/67890")
    resetServerEnvCache()
    vi.spyOn(console, "error").mockImplementation(() => {})
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network offline"))

    const reporter = createErrorReporter()
    expect(() =>
      reporter.captureException({
        message: "Payment webhook failure",
        operation: "webhooks.payments",
        requestId: "req-2",
        error: new Error("Stripe secret sk_live_secretvalue failed"),
      }),
    ).not.toThrow()

    await Promise.resolve()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe("https://o12345.ingest.sentry.io/api/67890/envelope/")
    const headers = init?.headers as Record<string, string>
    expect(headers["X-Sentry-Auth"]).toContain("sentry_key=publicKey123")
    expect(String(init?.body ?? "")).not.toContain("secretvalue")
    expect(String(init?.body ?? "")).toContain("sk_[REDACTED]")
  })
})
