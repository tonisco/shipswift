import {
  computeOutboxRetryDelaySeconds,
  DEFAULT_MAX_DISPATCH_ATTEMPTS,
  DEFAULT_MAX_OUTBOX_ATTEMPTS,
  type FailedOutboxJobView,
  type OutboxRecord,
  type OutboxStore,
} from "../jobs/ports"
import { getPgPool } from "./db"

function encodeFailedJobCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id }), "utf8").toString(
    "base64url",
  )
}

interface FailedOutboxRow {
  readonly id: string
  readonly event_type: string
  readonly aggregate_type: string
  readonly aggregate_id: string
  readonly attempts: number
  readonly failed_attempts: number
  readonly last_error: string | null
  readonly available_at: Date
  readonly created_at: Date
}

function mapFailedOutboxRow(row: FailedOutboxRow): FailedOutboxJobView {
  return {
    id: row.id,
    eventType: row.event_type,
    aggregateType: row.aggregate_type,
    aggregateId: row.aggregate_id,
    attempts: row.attempts,
    failedAttempts: row.failed_attempts,
    lastError: row.last_error,
    availableAt: row.available_at,
    createdAt: row.created_at,
  }
}

/**
 * PostgreSQL outbox repository adapter using FOR UPDATE SKIP LOCKED and a 5-minute claim lease.
 */
export class PgOutboxStore implements OutboxStore {
  async claimPending(
    limit: number,
    maxAttempts = DEFAULT_MAX_OUTBOX_ATTEMPTS,
    maxDispatchAttempts = DEFAULT_MAX_DISPATCH_ATTEMPTS,
  ): Promise<readonly OutboxRecord[]> {
    const pool = getPgPool()
    if (!pool) {
      return []
    }

    const client = await pool.connect()
    try {
      await client.query("BEGIN")
      // Quarantine permanently stalled dispatched events so crashed workers do not spin forever.
      await client.query(
        `
        UPDATE outbox_events
        SET status = 'failed',
            failed_attempts = GREATEST(failed_attempts, $1),
            last_error = COALESCE(last_error, 'Exceeded maximum dispatch attempts after worker stall.')
        WHERE status = 'dispatched'
          AND available_at <= NOW()
          AND attempts >= $2
        `,
        [maxAttempts, maxDispatchAttempts],
      )

      const result = await client.query<{
        id: string
        event_type: string
        aggregate_type: string
        aggregate_id: string
        payload: unknown
      }>(
        `
        WITH claimed AS (
          SELECT id
          FROM outbox_events
          WHERE available_at <= NOW()
            AND attempts < $3
            AND (
              status IN ('pending', 'dispatched')
              OR (status = 'failed' AND failed_attempts < $2)
            )
          ORDER BY created_at ASC
          LIMIT $1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE outbox_events AS o
        SET status = 'dispatched',
            attempts = o.attempts + 1,
            available_at = NOW() + INTERVAL '5 minutes'
        FROM claimed
        WHERE o.id = claimed.id
        RETURNING o.id, o.event_type, o.aggregate_type, o.aggregate_id, o.payload
        `,
        [limit, maxAttempts, maxDispatchAttempts],
      )
      await client.query("COMMIT")

      return result.rows.map((row) => ({
        id: row.id,
        eventType: row.event_type,
        aggregateType: row.aggregate_type,
        aggregateId: row.aggregate_id,
        payload: row.payload,
      }))
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  async releaseClaim(eventId: string, errorMessage?: string): Promise<void> {
    const pool = getPgPool()
    if (!pool) {
      return
    }

    await pool.query(
      `
      UPDATE outbox_events
      SET status = 'pending',
          available_at = NOW(),
          last_error = COALESCE($2, last_error)
      WHERE id = $1
        AND status = 'dispatched'
      `,
      [eventId, errorMessage ?? null],
    )
  }

  async markProcessed(eventId: string): Promise<void> {
    const pool = getPgPool()
    if (!pool) {
      return
    }

    await pool.query(
      `
      UPDATE outbox_events
      SET status = 'processed', processed_at = NOW(), last_error = NULL
      WHERE id = $1
      `,
      [eventId],
    )
  }

  async markFailed(eventId: string, errorMessage: string): Promise<void> {
    const pool = getPgPool()
    if (!pool) {
      return
    }

    const disableBackoff = process.env.VITEST === "true"
    const currentResult = await pool.query<{ failed_attempts: number }>(
      `
      SELECT failed_attempts
      FROM outbox_events
      WHERE id = $1
      `,
      [eventId],
    )
    const nextFailedAttempts = (currentResult.rows[0]?.failed_attempts ?? 0) + 1
    const delaySeconds = computeOutboxRetryDelaySeconds(nextFailedAttempts, { disableBackoff })

    await pool.query(
      `
      UPDATE outbox_events
      SET status = 'failed',
          failed_attempts = failed_attempts + 1,
          last_error = $2,
          available_at = NOW() + make_interval(secs => $3)
      WHERE id = $1 AND status NOT IN ('processed', 'failed')
      `,
      [eventId, errorMessage, delaySeconds],
    )
  }

  async countActive(): Promise<number> {
    const pool = getPgPool()
    if (!pool) {
      return 0
    }

    const result = await pool.query<{ count: number }>(
      `
      SELECT COUNT(*)::int AS count
      FROM outbox_events
      WHERE status IN ('pending', 'dispatched')
      `,
    )
    return result.rows[0]?.count ?? 0
  }

  async countFailed(): Promise<number> {
    const pool = getPgPool()
    if (!pool) {
      return 0
    }

    const result = await pool.query<{ count: number }>(
      `
      SELECT COUNT(*)::int AS count
      FROM outbox_events
      WHERE status = 'failed'
      `,
    )
    return result.rows[0]?.count ?? 0
  }

  async listFailed(input: {
    readonly limit: number
    readonly cursor?: { readonly createdAt: Date; readonly id: string } | null
  }): Promise<{
    readonly items: readonly FailedOutboxJobView[]
    readonly nextCursor: string | null
  }> {
    const pool = getPgPool()
    if (!pool) {
      return { items: [], nextCursor: null }
    }

    const params: unknown[] = [input.limit + 1]
    const cursorClause = input.cursor
      ? (() => {
          params.push(input.cursor.createdAt, input.cursor.id)
          return "AND (created_at < $2 OR (created_at = $2 AND id < $3::uuid))"
        })()
      : ""

    const result = await pool.query<FailedOutboxRow>(
      `
      SELECT id, event_type, aggregate_type, aggregate_id, attempts, failed_attempts,
             last_error, available_at, created_at
      FROM outbox_events
      WHERE status = 'failed'
        ${cursorClause}
      ORDER BY created_at DESC, id DESC
      LIMIT $1
      `,
      params,
    )

    const hasMore = result.rows.length > input.limit
    const rows = hasMore ? result.rows.slice(0, input.limit) : result.rows
    const last = rows[rows.length - 1]
    return {
      items: rows.map(mapFailedOutboxRow),
      nextCursor: hasMore && last ? encodeFailedJobCursor(last.created_at, last.id) : null,
    }
  }

  async replayFailed(eventId: string): Promise<FailedOutboxJobView | null> {
    const pool = getPgPool()
    if (!pool) {
      return null
    }

    const result = await pool.query<FailedOutboxRow>(
      `
      UPDATE outbox_events
      SET status = 'pending',
          failed_attempts = 0,
          attempts = 0,
          available_at = NOW(),
          last_error = NULL
      WHERE id = $1::uuid
        AND status = 'failed'
      RETURNING id, event_type, aggregate_type, aggregate_id, attempts, failed_attempts,
                last_error, available_at, created_at
      `,
      [eventId],
    )

    const row = result.rows[0]
    return row ? mapFailedOutboxRow(row) : null
  }
}
