import type { OutboxRecord, OutboxStore } from "../jobs/ports"
import { getPgPool } from "./db"

/**
 * PostgreSQL outbox repository adapter using FOR UPDATE SKIP LOCKED.
 */
export class PgOutboxStore implements OutboxStore {
  async claimPending(limit: number): Promise<readonly OutboxRecord[]> {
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
          WHERE status = 'pending' AND available_at <= NOW()
          ORDER BY created_at ASC
          LIMIT $1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE outbox_events AS o
        SET status = 'dispatched', attempts = o.attempts + 1
        FROM claimed
        WHERE o.id = claimed.id
        RETURNING o.id, o.event_type, o.aggregate_type, o.aggregate_id, o.payload
        `,
        [limit],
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
      SET status = 'failed', last_error = $2
      WHERE id = $1
      `,
      [eventId, errorMessage],
    )
  }
}
