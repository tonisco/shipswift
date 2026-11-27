import { connection, NextResponse } from "next/server"
import type { ZodType } from "zod"

import { assertTrustedOrigin } from "../auth/session"
import { reportSystemError } from "../composition/system"
import { DomainError, ValidationError } from "../modules/identity/domain/errors"

export function apiErrorResponse(options: {
  readonly status: number
  readonly code: string
  readonly message: string
  readonly fieldErrors?: Record<string, string[]>
  readonly requestId?: string
}): NextResponse {
  const requestId = options.requestId ?? crypto.randomUUID()
  return NextResponse.json(
    {
      error: {
        code: options.code,
        message: options.message,
        ...(options.fieldErrors ? { fieldErrors: options.fieldErrors } : {}),
        requestId,
      },
    },
    { status: options.status },
  )
}

export async function parseJsonBody<T>(request: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    throw new DomainError({
      code: "invalid_json",
      httpStatus: 400,
      message: "Request body must be valid JSON.",
    })
  }

  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {}
    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".") || "root"
      fieldErrors[key] ??= []
      fieldErrors[key].push(issue.message)
    }
    throw new ValidationError("Submitted fields did not pass validation.", fieldErrors)
  }

  return parsed.data
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown"
  }
  return request.headers.get("x-real-ip")?.trim() || "local"
}

export async function withApiHandler(
  request: Request,
  options: { readonly mutation?: boolean; readonly operation: string },
  fn: (requestId: string) => Promise<NextResponse>,
): Promise<NextResponse> {
  if (request.method === "GET" && process.env.VITEST !== "true") {
    await connection()
  }

  const requestId = crypto.randomUUID()
  try {
    if (options.mutation) {
      assertTrustedOrigin(request)
    }
    return await fn(requestId)
  } catch (error) {
    if (error instanceof DomainError) {
      return apiErrorResponse({
        status: error.httpStatus,
        code: error.code,
        message: error.message,
        fieldErrors: error.fieldErrors,
        requestId,
      })
    }

    reportSystemError(`API error in ${options.operation}`, requestId, error)
    return apiErrorResponse({
      status: 500,
      code: "internal_error",
      message: "An unexpected error occurred.",
      requestId,
    })
  }
}

export function assertValidUuid(value: string, label = "identifier"): string {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!uuidRegex.test(value)) {
    throw new DomainError({
      code: "invalid_identifier",
      httpStatus: 400,
      message: `Invalid ${label}.`,
    })
  }
  return value
}
