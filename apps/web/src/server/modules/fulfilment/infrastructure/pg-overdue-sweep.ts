import { randomUUID } from "node:crypto"

import { getServerEnv } from "../../../config/env"
import { getPgPool } from "../../../infrastructure/db"
import { DEFAULT_CARRIER_CONFIRMATION_SLA_MINUTES } from "../domain/fulfilment"

/**
 * Scans awaiting-confirmation bookings past SLA and opens one deduplicated
 * exception item per overdue booking using raw pg so it works in both Next.js and
 * the standalone Node worker bundle.
 */
export async function detectOverdueCarrierConfirmationsPg(
  input: {
    readonly companyIds?: readonly string[]
    readonly olderThanMinutes?: number
    readonly now?: Date
  } = {},
): Promise<number> {
  if (input.companyIds && input.companyIds.length === 0) return 0
  const now = input.now ?? new Date()
  const configuredSla = getServerEnv().CARRIER_CONFIRMATION_SLA_MINUTES
  const slaMinutes =
    input.olderThanMinutes ??
    (Number.isFinite(configuredSla) && configuredSla > 0
      ? configuredSla
      : DEFAULT_CARRIER_CONFIRMATION_SLA_MINUTES)
  const cutoff = new Date(now.getTime() - slaMinutes * 60_000)

  const pool = getPgPool()
  if (!pool) return 0
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const companyClause = input.companyIds ? "AND b.company_id = ANY($2::uuid[])" : ""
    const overdue = await client.query<{
      id: string
      reference: string
      company_id: string
      created_at: Date
    }>(
      `SELECT b.id, b.reference, b.company_id, b.created_at
       FROM bookings b
       WHERE b.status = 'awaiting_carrier_confirmation'
         AND b.created_at <= $1
         ${companyClause}
         AND NOT EXISTS (
           SELECT 1
           FROM exception_items ei
           WHERE ei.active_dedupe_key = ('overdue_carrier_confirmation:' || b.id::text)
              OR (
                ei.booking_id = b.id
                AND ei.exception_type = 'overdue_carrier_confirmation'
              )
         )
       ORDER BY b.created_at ASC
       LIMIT 100
       FOR UPDATE OF b SKIP LOCKED`,
      input.companyIds ? [cutoff, [...input.companyIds]] : [cutoff],
    )

    let openedCount = 0
    for (const row of overdue.rows) {
      const dedupeKey = `overdue_carrier_confirmation:${row.id}`
      const existing = await client.query(
        `SELECT id FROM exception_items
         WHERE active_dedupe_key = $1
            OR (booking_id = $2::uuid AND exception_type = 'overdue_carrier_confirmation')
         LIMIT 1`,
        [dedupeKey, row.id],
      )
      if ((existing.rowCount ?? 0) > 0) {
        continue
      }

      const exceptionId = randomUUID()
      const dueAt = new Date(row.created_at.getTime() + slaMinutes * 60_000)
      const reason = `Carrier confirmation overdue for booking ${row.reference} (created ${row.created_at.toISOString()}).`
      const inserted = await client.query(
        `INSERT INTO exception_items (
           id, company_id, booking_id, exception_type, active_dedupe_key,
           reason, status, due_at, next_action, created_at, updated_at
         )
         VALUES ($1::uuid, $2::uuid, $3::uuid, 'overdue_carrier_confirmation', $4,
                 $5, 'open', $6, $7, $8, $8)
         ON CONFLICT (active_dedupe_key) DO NOTHING
         RETURNING id`,
        [
          exceptionId,
          row.company_id,
          row.id,
          dedupeKey,
          reason,
          dueAt,
          "Follow up with assigned carrier or confirm/reject booking.",
          now,
        ],
      )

      if ((inserted.rowCount ?? 0) > 0) {
        await client.query(
          `INSERT INTO audit_events (id, company_id, action, resource_type, resource_id, metadata, created_at)
           VALUES ($1::uuid, $2::uuid, 'fulfilment.exception_auto_opened', 'exception_item', $3, $4::jsonb, $5)`,
          [
            randomUUID(),
            row.company_id,
            exceptionId,
            JSON.stringify({
              bookingId: row.id,
              bookingReference: row.reference,
              exceptionType: "overdue_carrier_confirmation",
              slaMinutes,
            }),
            now,
          ],
        )
        openedCount += 1
      }
    }

    await client.query("COMMIT")
    return openedCount
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  } finally {
    client.release()
  }
}
