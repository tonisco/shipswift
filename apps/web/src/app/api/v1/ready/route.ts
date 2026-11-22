import { connection, NextResponse } from "next/server"

import { readinessResponseSchema } from "@/contracts/system"
import { getReadinessStatus, reportSystemError } from "@/server/composition/system"

/**
 * GET /api/v1/ready
 * Verifies PostgreSQL connectivity matching docs/openapi.yaml.
 */
export async function GET(): Promise<NextResponse> {
  await connection()

  try {
    const status = await getReadinessStatus()
    if (!status.ready) {
      const requestId = crypto.randomUUID()
      return NextResponse.json(
        {
          error: {
            code: "service_unavailable",
            message: "Required database dependency is unavailable.",
            requestId,
          },
        },
        { status: 503 },
      )
    }

    const payload = readinessResponseSchema.parse({
      data: {
        status: "ready",
        database: status.database,
        timestamp: status.timestamp,
      },
    })
    return NextResponse.json(payload, { status: 200 })
  } catch (error) {
    const requestId = crypto.randomUUID()
    reportSystemError("Readiness check failed", requestId, error)
    return NextResponse.json(
      {
        error: {
          code: "service_unavailable",
          message: "Readiness check failed.",
          requestId,
        },
      },
      { status: 503 },
    )
  }
}
