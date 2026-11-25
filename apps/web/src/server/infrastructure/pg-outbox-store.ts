import { DEFAULT_MAX_OUTBOX_ATTEMPTS, type OutboxRecord, type OutboxStore } from "../jobs/ports"
import { getPgPool } from "./db"

/**
 * PostgreSQL outbox repository adapter using FOR UPDATE SKIP LOCKED and a 5-minute claim lease.
 */
export class PgOutboxStore implements OutboxStore {
  async claimPending(
    limit: number,
    maxAttempts = DEFAULT_MAX_OUTBOX_ATTEMPTS,
  ): Promise<readonly OutboxRecord[]> {
    const pool = getPgPool()
    if (!pool) {
      return []
    }

    const client = await pool.connect()
    try {
      await client.query("BEGIN")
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
        [limit, maxAttempts],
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

    await pool.query(
      `
      UPDATE outbox_events
      SET status = 'failed',
          failed_attempts = failed_attempts + 1,
          last_error = $2,
          available_at = NOW()
      WHERE id = $1 AND status NOT IN ('processed', 'failed')
      `,
      [eventId, errorMessage],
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
}
