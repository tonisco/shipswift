import { getPgPool } from "../../../infrastructure/db"
import type { RateLimiter } from "../application/ports"

/**
 * Shared PostgreSQL rate limiter for public intake routes (safe across serverless/node workers).
 */
export class PgRateLimiter implements RateLimiter {
  async consume(input: {
    readonly key: string
    readonly limit: number
    readonly windowSeconds: number
  }): Promise<{ readonly allowed: boolean; readonly remaining: number; readonly resetAt: Date }> {
    const pool = getPgPool()
    if (!pool) {
      return {
        allowed: true,
        remaining: input.limit,
        resetAt: new Date(Date.now() + input.windowSeconds * 1000),
      }
    }

    const result = await pool.query<{ count: number; reset_at: Date }>(
      `
      INSERT INTO rate_limit_buckets (key, count, reset_at)
      VALUES ($1, 1, NOW() + make_interval(secs => $2))
      ON CONFLICT (key)
      DO UPDATE SET
        count = CASE
          WHEN rate_limit_buckets.reset_at <= NOW() THEN 1
          ELSE rate_limit_buckets.count + 1
        END,
        reset_at = CASE
          WHEN rate_limit_buckets.reset_at <= NOW() THEN NOW() + make_interval(secs => $2)
          ELSE rate_limit_buckets.reset_at
        END
      RETURNING count, reset_at
      `,
      [input.key, input.windowSeconds],
    )

    const row = result.rows[0]!
    return {
      allowed: row.count <= input.limit,
      remaining: Math.max(0, input.limit - row.count),
      resetAt: row.reset_at,
    }
  }
}
