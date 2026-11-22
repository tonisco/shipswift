import { connection, NextResponse } from "next/server"

import { healthResponseSchema } from "@/contracts/system"
import { getHealthStatus, reportSystemError } from "@/server/composition/system"

/**
 * GET /api/v1/health
 * Process liveness endpoint matching docs/openapi.yaml without external dependency calls.
 */
export async function GET(): Promise<NextResponse> {
  await connection()

  try {
    const payload = healthResponseSchema.parse({
      data: getHealthStatus(),
    })
    return NextResponse.json(payload, { status: 200 })
  } catch (error) {
    const requestId = crypto.randomUUID()
    reportSystemError("Health check failed", requestId, error)
    return NextResponse.json(
      {
        error: {
          code: "internal_error",
          message: "Health check failed.",
          requestId,
        },
      },
      { status: 500 },
    )
  }
}
