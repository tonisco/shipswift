import type { PoolClient } from "pg"

import { getPgPool } from "../../../infrastructure/db"
import type { CommunicationsRepository, CreateInquiryPersistenceInput } from "../application/ports"
import {
  COMMUNICATIONS_EVENT_TYPES,
  type EmailDeliveryRecord,
  type EmailDeliveryStatus,
  type InquiryStatus,
  mapProviderEventToDeliveryStatus,
  needsInquiryDispatch,
  type PublicInquiryRecord,
  redactSensitiveText,
  shouldAdvanceEmailDeliveryStatus,
} from "../domain/email"

interface PublicInquiryRow {
  readonly id: string
  readonly name: string
  readonly email: string
  readonly company_name: string
  readonly topic: string
  readonly frequency: string | null
  readonly message: string
  readonly status: InquiryStatus
  readonly assigned_staff_id: string | null
  readonly resolution_notes: string | null
  readonly outbox_event_id: string | null
  readonly created_at: Date
  readonly updated_at: Date
}

interface EmailDeliveryRow {
  readonly id: string
  readonly internal_message_id: string
  readonly provider: string
  readonly provider_account_id: string
  readonly external_message_id: string | null
  readonly recipient_email: string
  readonly template_name: string
  readonly status: EmailDeliveryStatus
  readonly last_error: string | null
  readonly outbox_event_id: string | null
  readonly created_at: Date
}

function mapInquiry(row: PublicInquiryRow): PublicInquiryRecord {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    companyName: row.company_name,
    topic: row.topic,
    frequency: row.frequency,
    message: row.message,
    status: row.status,
    assignedStaffId: row.assigned_staff_id,
    resolutionNotes: row.resolution_notes,
    outboxEventId: row.outbox_event_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapDelivery(row: EmailDeliveryRow): EmailDeliveryRecord {
  return {
    id: row.id,
    internalMessageId: row.internal_message_id,
    provider: row.provider,
    providerAccountId: row.provider_account_id,
    externalMessageId: row.external_message_id,
    recipientEmail: row.recipient_email,
    templateName: row.template_name,
    status: row.status,
    lastError: row.last_error,
    outboxEventId: row.outbox_event_id,
    createdAt: row.created_at,
  }
}

function encodeInquiryCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id }), "utf8").toString(
    "base64url",
  )
}

async function upsertSuppressionForDelivery(
  client: PoolClient,
  input: {
    readonly recipientEmail: string
    readonly status: EmailDeliveryStatus
    readonly provider: string
    readonly sourceEventId: string | null
    readonly reason: string | null
  },
): Promise<void> {
  if (input.status !== "bounced" && input.status !== "complained") {
    return
  }
  const normalizedEmail = input.recipientEmail.trim().toLowerCase()
  const reasonText =
    input.reason ??
    (input.status === "complained"
      ? "Recipient marked message as spam/complaint."
      : "Hard bounce reported by email provider.")
  await client.query(
    `
    INSERT INTO email_suppressions (id, email, reason, provider, source_event_id, updated_at)
    VALUES ($1::uuid, $2, $3, $4, $5, NOW())
    ON CONFLICT (email)
    DO UPDATE SET
      reason = EXCLUDED.reason,
      provider = COALESCE(EXCLUDED.provider, email_suppressions.provider),
      source_event_id = COALESCE(EXCLUDED.source_event_id, email_suppressions.source_event_id),
      updated_at = NOW()
    `,
    [crypto.randomUUID(), normalizedEmail, reasonText, input.provider, input.sourceEventId],
  )
}

function isTerminalDeliveryFailure(status: EmailDeliveryStatus): boolean {
  return (
    status === "bounced" ||
    status === "complained" ||
    status === "failed" ||
    status === "suppressed"
  )
}

async function applyEmailDeliveryTransition(
  client: PoolClient,
  input: {
    readonly deliveryId: string
    readonly currentStatus: EmailDeliveryStatus
    readonly outboxEventId: string | null
    readonly nextStatus: EmailDeliveryStatus
    readonly reason: string | null
  },
): Promise<EmailDeliveryStatus> {
  const shouldAdvance = shouldAdvanceEmailDeliveryStatus(input.currentStatus, input.nextStatus)

  if (!shouldAdvance) {
    if (input.nextStatus === input.currentStatus && input.reason) {
      await client.query(
        `
        UPDATE email_deliveries
        SET last_error = COALESCE($2, last_error),
            updated_at = NOW()
        WHERE id = $1::uuid
        `,
        [input.deliveryId, input.reason],
      )
    }
    return input.currentStatus
  }

  await client.query(
    `
    UPDATE email_deliveries
    SET status = $2::"EmailDeliveryStatus",
        last_error = COALESCE($3, last_error),
        updated_at = NOW()
    WHERE id = $1::uuid
    `,
    [input.deliveryId, input.nextStatus, input.reason],
  )

  if (input.outboxEventId) {
    if (isTerminalDeliveryFailure(input.nextStatus)) {
      await client.query(
        `
        UPDATE public_inquiries
        SET status = CASE
              WHEN status = 'resolved'::"InquiryStatus" THEN 'resolved'::"InquiryStatus"
              ELSE 'failed'::"InquiryStatus"
            END,
            updated_at = NOW()
        WHERE outbox_event_id = $1::uuid
        `,
        [input.outboxEventId],
      )
    } else if (input.nextStatus === "delivered") {
      await client.query(
        `
        UPDATE public_inquiries
        SET status = CASE
              WHEN status IN ('received'::"InquiryStatus", 'queued'::"InquiryStatus")
                THEN 'dispatched'::"InquiryStatus"
              ELSE status
            END,
            updated_at = NOW()
        WHERE outbox_event_id = $1::uuid
        `,
        [input.outboxEventId],
      )
    }
  }

  return input.nextStatus
}

interface DeferredWebhookRow {
  readonly id: string
  readonly provider: string
  readonly event_type: string
  readonly payload: {
    readonly data?: {
      readonly reason?: string
      readonly bounce?: { readonly message?: string }
    }
  } | null
}

async function reconcileDeferredEmailWebhooks(
  client: PoolClient,
  input: {
    readonly deliveryId: string
    readonly provider: string
    readonly recipientEmail: string
    readonly currentStatus: EmailDeliveryStatus
    readonly outboxEventId: string | null
    readonly externalMessageId: string
  },
): Promise<EmailDeliveryStatus> {
  const deferred = await client.query<DeferredWebhookRow & { external_event_id: string }>(
    `
    SELECT id, provider, external_event_id, event_type, payload
    FROM webhook_events
    WHERE status = 'received'::"WebhookStatus"
      AND provider = $2
      AND (payload->'data'->>'email_id' = $1 OR payload->'data'->>'id' = $1)
    ORDER BY received_at ASC
    FOR UPDATE
    `,
    [input.externalMessageId, input.provider],
  )

  let effectiveStatus = input.currentStatus
  for (const row of deferred.rows) {
    const mappedStatus = mapProviderEventToDeliveryStatus(row.event_type)
    const rawReason = row.payload?.data?.bounce?.message ?? row.payload?.data?.reason ?? null
    const reason = rawReason ? redactSensitiveText(rawReason) : null

    if (mappedStatus) {
      effectiveStatus = await applyEmailDeliveryTransition(client, {
        deliveryId: input.deliveryId,
        currentStatus: effectiveStatus,
        outboxEventId: input.outboxEventId,
        nextStatus: mappedStatus,
        reason,
      })
      await upsertSuppressionForDelivery(client, {
        recipientEmail: input.recipientEmail,
        status: mappedStatus,
        provider: row.provider,
        sourceEventId: row.external_event_id,
        reason,
      })
    }

    await client.query(
      `
      UPDATE webhook_events
      SET status = 'processed'::"WebhookStatus",
          processed_at = NOW()
      WHERE id = $1::uuid
      `,
      [row.id],
    )

    await client.query(
      `
      INSERT INTO audit_events (id, action, resource_type, resource_id, metadata)
      VALUES ($1::uuid, 'communications.email_webhook_processed', 'email_delivery', $2, $3::jsonb)
      `,
      [
        crypto.randomUUID(),
        input.externalMessageId,
        JSON.stringify({
          provider: row.provider,
          eventType: row.event_type,
          deliveryStatus: mappedStatus,
          reconciledAfterDispatch: true,
        }),
      ],
    )
  }

  return effectiveStatus
}

async function acquireExternalMessageLock(
  client: PoolClient,
  externalMessageId: string | null | undefined,
): Promise<void> {
  if (!externalMessageId) {
    return
  }
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [
    `email_delivery:${externalMessageId}`,
  ])
}

/**
 * PostgreSQL CommunicationsRepository using pg pool so Next.js and CJS worker share one adapter.
 */
export class PgCommunicationsRepository implements CommunicationsRepository {
  async createPublicInquiryWithOutbox(
    input: CreateInquiryPersistenceInput,
  ): Promise<{ readonly inquiry: PublicInquiryRecord; readonly delivery: EmailDeliveryRecord }> {
    const pool = getPgPool()
    if (!pool) {
      throw new Error("DATABASE_URL is required for communications persistence.")
    }

    const inquiryId = crypto.randomUUID()
    const outboxId = crypto.randomUUID()
    const deliveryId = crypto.randomUUID()
    const auditId = crypto.randomUUID()

    const client = await pool.connect()
    try {
      await client.query("BEGIN")

      await client.query(
        `
        INSERT INTO outbox_events (id, event_type, aggregate_type, aggregate_id, payload, status)
        VALUES ($1::uuid, $2, 'public_inquiry', $3, $4::jsonb, 'pending')
        `,
        [
          outboxId,
          COMMUNICATIONS_EVENT_TYPES.SEND_INQUIRY_NOTIFICATION,
          inquiryId,
          JSON.stringify({
            inquiryId,
            internalMessageId: input.deliveryInternalMessageId,
          }),
        ],
      )

      const inquiryResult = await client.query<PublicInquiryRow>(
        `
        INSERT INTO public_inquiries (
          id, name, email, company_name, topic, frequency, message, status, outbox_event_id, updated_at
        )
        VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, 'queued', $8::uuid, NOW())
        RETURNING *
        `,
        [
          inquiryId,
          input.name,
          input.email,
          input.companyName,
          input.topic,
          input.frequency,
          input.message,
          outboxId,
        ],
      )

      const deliveryResult = await client.query<EmailDeliveryRow>(
        `
        INSERT INTO email_deliveries (
          id, internal_message_id, provider, provider_account_id, recipient_email,
          template_name, status, outbox_event_id, updated_at
        )
        VALUES ($1::uuid, $2, $3, $4, $5, $6, 'queued', $7::uuid, NOW())
        RETURNING *
        `,
        [
          deliveryId,
          input.deliveryInternalMessageId,
          input.provider,
          input.providerAccountId,
          input.recipientEmail,
          input.templateName,
          outboxId,
        ],
      )

      await client.query(
        `
        INSERT INTO audit_events (id, action, resource_type, resource_id, request_id, metadata)
        VALUES ($1::uuid, 'public.inquiry_submitted', 'public_inquiry', $2, $3, $4::jsonb)
        `,
        [
          auditId,
          inquiryId,
          input.requestId,
          JSON.stringify({
            topic: input.topic,
            companyName: input.companyName,
          }),
        ],
      )

      await client.query("COMMIT")

      return {
        inquiry: mapInquiry(inquiryResult.rows[0]!),
        delivery: mapDelivery(deliveryResult.rows[0]!),
      }
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  async findInquiryForDispatch(
    inquiryId: string,
    internalMessageId: string,
  ): Promise<PublicInquiryRecord | null> {
    const pool = getPgPool()
    if (!pool) {
      return null
    }

    const result = await pool.query<
      PublicInquiryRow & {
        delivery_status: EmailDeliveryStatus
        external_message_id: string | null
      }
    >(
      `SELECT i.*, d.status AS delivery_status, d.external_message_id
       FROM public_inquiries i JOIN email_deliveries d ON d.outbox_event_id = i.outbox_event_id
       WHERE i.id = $1::uuid AND d.internal_message_id = $2`,
      [inquiryId, internalMessageId],
    )
    const row = result.rows[0]
    return row && needsInquiryDispatch(row.delivery_status, row.external_message_id)
      ? mapInquiry(row)
      : null
  }

  async listInquiries(input: {
    readonly limit: number
    readonly status?: InquiryStatus
    readonly cursor?: { readonly createdAt: Date; readonly id: string } | null
  }): Promise<{
    readonly items: readonly PublicInquiryRecord[]
    readonly nextCursor: string | null
  }> {
    const pool = getPgPool()
    if (!pool) {
      return { items: [], nextCursor: null }
    }

    const params: unknown[] = []
    const conditions: string[] = []
    if (input.status) {
      params.push(input.status)
      conditions.push(`status = $${params.length}::"InquiryStatus"`)
    }
    if (input.cursor) {
      params.push(input.cursor.createdAt, input.cursor.id)
      conditions.push(
        `(created_at < $${params.length - 1} OR (created_at = $${params.length - 1} AND id < $${params.length}::uuid))`,
      )
    }
    params.push(input.limit + 1)
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : ""

    const result = await pool.query<PublicInquiryRow>(
      `SELECT * FROM public_inquiries ${whereClause} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`,
      params,
    )

    const hasMore = result.rows.length > input.limit
    const pageRows = hasMore ? result.rows.slice(0, input.limit) : result.rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows.map(mapInquiry),
      nextCursor: hasMore && last ? encodeInquiryCursor(last.created_at, last.id) : null,
    }
  }

  async isEmailSuppressed(email: string): Promise<boolean> {
    const pool = getPgPool()
    if (!pool) {
      return false
    }
    const result = await pool.query<{ exists: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM email_suppressions WHERE email = $1) AS exists`,
      [email.trim().toLowerCase()],
    )
    return Boolean(result.rows[0]?.exists)
  }

  async isCategoryOptedOut(
    email: string,
    category: "shipment_updates" | "billing_updates",
  ): Promise<boolean> {
    const pool = getPgPool()
    if (!pool) {
      return false
    }
    const column =
      category === "shipment_updates" ? "up.shipment_updates_email" : "up.billing_updates_email"
    const result = await pool.query<{ allowed: boolean }>(
      `
      SELECT ${column} AS allowed
      FROM "user" u
      JOIN user_preferences up ON up.user_id = u.id
      WHERE LOWER(u.email) = $1
        AND u.deleted_at IS NULL
      LIMIT 1
      `,
      [email.trim().toLowerCase()],
    )
    const row = result.rows[0]
    return row ? row.allowed === false : false
  }

  async updateInquiryStatus(
    inquiryId: string,
    input: {
      readonly status: InquiryStatus
      readonly assignedStaffId?: string | null
      readonly resolutionNotes?: string | null
      readonly actorId: string
      readonly requestId: string
    },
  ): Promise<PublicInquiryRecord | null> {
    const pool = getPgPool()
    if (!pool) {
      return null
    }

    const client = await pool.connect()
    try {
      await client.query("BEGIN")
      const result = await client.query<PublicInquiryRow>(
        `
        UPDATE public_inquiries
        SET status = $2::"InquiryStatus",
            assigned_staff_id = COALESCE($3, assigned_staff_id),
            resolution_notes = COALESCE($4, resolution_notes),
            updated_at = NOW()
        WHERE id = $1::uuid
        RETURNING *
        `,
        [inquiryId, input.status, input.assignedStaffId ?? null, input.resolutionNotes ?? null],
      )

      if (!result.rows[0]) {
        await client.query("ROLLBACK")
        return null
      }

      await client.query(
        `
        INSERT INTO audit_events (id, actor_id, action, resource_type, resource_id, request_id, metadata)
        VALUES ($1::uuid, $2, 'public.inquiry_updated', 'public_inquiry', $3, $4, $5::jsonb)
        `,
        [
          crypto.randomUUID(),
          input.actorId,
          inquiryId,
          input.requestId,
          JSON.stringify({ status: input.status }),
        ],
      )

      await client.query("COMMIT")
      return mapInquiry(result.rows[0])
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  async recordEmailDelivery(input: {
    readonly internalMessageId: string
    readonly provider: string
    readonly providerAccountId: string
    readonly externalMessageId: string | null
    readonly recipientEmail: string
    readonly templateName: string
    readonly status: EmailDeliveryStatus
    readonly lastError: string | null
    readonly outboxEventId?: string | null
  }): Promise<EmailDeliveryRecord> {
    const pool = getPgPool()
    if (!pool) {
      throw new Error("DATABASE_URL is required for email delivery tracking.")
    }

    const client = await pool.connect()
    try {
      await client.query("BEGIN")
      await acquireExternalMessageLock(client, input.externalMessageId)
      const result = await client.query<EmailDeliveryRow>(
        `
        INSERT INTO email_deliveries (
          id, internal_message_id, provider, provider_account_id, external_message_id,
          recipient_email, template_name, status, last_error, outbox_event_id, updated_at
        )
        VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8::"EmailDeliveryStatus", $9, $10::uuid, NOW())
        ON CONFLICT (internal_message_id)
        DO UPDATE SET
          external_message_id = COALESCE(EXCLUDED.external_message_id, email_deliveries.external_message_id),
          status = EXCLUDED.status,
          last_error = EXCLUDED.last_error,
          updated_at = NOW()
        RETURNING *
        `,
        [
          crypto.randomUUID(),
          input.internalMessageId,
          input.provider,
          input.providerAccountId,
          input.externalMessageId,
          input.recipientEmail,
          input.templateName,
          input.status,
          input.lastError,
          input.outboxEventId ?? null,
        ],
      )

      const row = result.rows[0]!
      if (row.external_message_id) {
        const reconciledStatus = await reconcileDeferredEmailWebhooks(client, {
          deliveryId: row.id,
          provider: row.provider,
          recipientEmail: row.recipient_email,
          currentStatus: row.status,
          outboxEventId: row.outbox_event_id,
          externalMessageId: row.external_message_id,
        })
        await client.query("COMMIT")
        return { ...mapDelivery(row), status: reconciledStatus }
      }

      await client.query("COMMIT")
      return mapDelivery(row)
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  async markInquiryDeliveryResult(input: {
    readonly inquiryId: string
    readonly deliveryInternalMessageId: string
    readonly inquiryStatus: "dispatched" | "failed"
    readonly deliveryStatus: "accepted" | "failed" | "suppressed"
    readonly externalMessageId?: string | null
    readonly errorMessage?: string | null
  }): Promise<"recorded" | "already_handled"> {
    const pool = getPgPool()
    if (!pool) {
      throw new Error("DATABASE_URL is required for inquiry delivery tracking.")
    }

    const client = await pool.connect()
    try {
      await client.query("BEGIN")
      await acquireExternalMessageLock(client, input.externalMessageId)
      const lockedDelivery = await client.query<{
        id: string
        provider: string
        recipient_email: string
        status: EmailDeliveryStatus
        outbox_event_id: string | null
        external_message_id: string | null
      }>(
        `
        SELECT id, provider, recipient_email, status, outbox_event_id, external_message_id
        FROM email_deliveries
        WHERE internal_message_id = $1
        FOR UPDATE
        `,
        [input.deliveryInternalMessageId],
      )

      let effectiveStatus: EmailDeliveryStatus = input.deliveryStatus
      let isRetryRecovery = false
      const existingDelivery = lockedDelivery.rows[0]
      if (existingDelivery) {
        // Another worker or webhook may have confirmed the send while this attempt was in flight.
        if (
          input.deliveryStatus === "failed" &&
          !needsInquiryDispatch(existingDelivery.status, existingDelivery.external_message_id)
        ) {
          await client.query("COMMIT")
          return "already_handled"
        }
        isRetryRecovery =
          existingDelivery.status === "failed" &&
          (input.deliveryStatus === "accepted" || input.deliveryStatus === "suppressed") &&
          (existingDelivery.external_message_id === null ||
            (input.externalMessageId != null &&
              existingDelivery.external_message_id !== input.externalMessageId))

        effectiveStatus =
          isRetryRecovery ||
          shouldAdvanceEmailDeliveryStatus(existingDelivery.status, input.deliveryStatus)
            ? input.deliveryStatus
            : existingDelivery.status

        await client.query(
          `
          UPDATE email_deliveries
          SET status = $2::"EmailDeliveryStatus",
              external_message_id = COALESCE($3, external_message_id),
              last_error = CASE WHEN $5::boolean THEN NULL ELSE COALESCE($4, last_error) END,
              updated_at = NOW()
          WHERE id = $1::uuid
          `,
          [
            existingDelivery.id,
            effectiveStatus,
            input.externalMessageId ?? null,
            input.errorMessage ?? null,
            isRetryRecovery,
          ],
        )

        const messageId = input.externalMessageId ?? existingDelivery.external_message_id
        if (messageId) {
          effectiveStatus = await reconcileDeferredEmailWebhooks(client, {
            deliveryId: existingDelivery.id,
            provider: existingDelivery.provider,
            recipientEmail: existingDelivery.recipient_email,
            currentStatus: effectiveStatus,
            outboxEventId: existingDelivery.outbox_event_id,
            externalMessageId: messageId,
          })
        }
      }

      const targetInquiryStatus: InquiryStatus = isTerminalDeliveryFailure(effectiveStatus)
        ? "failed"
        : input.inquiryStatus
      const allowFailedRecovery = isRetryRecovery && !isTerminalDeliveryFailure(effectiveStatus)

      await client.query(
        `
        UPDATE public_inquiries
        SET status = CASE
              WHEN status = 'resolved'::"InquiryStatus" THEN 'resolved'::"InquiryStatus"
              WHEN status = 'failed'::"InquiryStatus" AND $2::"InquiryStatus" = 'dispatched'::"InquiryStatus"
                AND NOT $3::boolean
                THEN 'failed'::"InquiryStatus"
              ELSE $2::"InquiryStatus"
            END,
            updated_at = NOW()
        WHERE id = $1::uuid
        `,
        [input.inquiryId, targetInquiryStatus, allowFailedRecovery],
      )

      await client.query("COMMIT")
      return "recorded"
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  async processEmailWebhookEventAtomic(input: {
    readonly provider: string
    readonly externalEventId: string
    readonly eventType: string
    readonly externalMessageId: string | null
    readonly deliveryStatus: EmailDeliveryStatus | null
    readonly reason: string | null
    readonly payload: Record<string, unknown>
  }): Promise<{
    readonly duplicate: boolean
    readonly deliveryStatus: EmailDeliveryStatus | null
  }> {
    const pool = getPgPool()
    if (!pool) {
      throw new Error("DATABASE_URL is required for email webhook processing.")
    }

    const client = await pool.connect()
    try {
      await client.query("BEGIN")
      await acquireExternalMessageLock(client, input.externalMessageId)
      const inserted = await client.query<{ id: string }>(
        `
        INSERT INTO webhook_events (id, provider, provider_account_id, external_event_id, event_type, status, payload)
        VALUES ($1::uuid, $2, 'default', $3, $4, 'received'::"WebhookStatus", $5::jsonb)
        ON CONFLICT (provider, provider_account_id, external_event_id) DO NOTHING
        RETURNING id
        `,
        [
          crypto.randomUUID(),
          input.provider,
          input.externalEventId,
          input.eventType,
          JSON.stringify(input.payload),
        ],
      )

      let webhookId = inserted.rows[0]?.id ?? null
      const wasExisting = webhookId === null

      if (wasExisting) {
        const existing = await client.query<{ id: string; status: string }>(
          `
          SELECT id, status
          FROM webhook_events
          WHERE provider = $1 AND provider_account_id = 'default' AND external_event_id = $2
          FOR UPDATE
          `,
          [input.provider, input.externalEventId],
        )
        const existingRow = existing.rows[0]
        if (!existingRow || existingRow.status === "processed") {
          await client.query("COMMIT")
          return { duplicate: true, deliveryStatus: null }
        }
        webhookId = existingRow.id
      }

      if (!input.deliveryStatus || !input.externalMessageId) {
        await client.query(
          `
          UPDATE webhook_events
          SET status = 'processed'::"WebhookStatus",
              processed_at = NOW()
          WHERE id = $1::uuid
          `,
          [webhookId],
        )
        await client.query("COMMIT")
        return { duplicate: wasExisting, deliveryStatus: null }
      }

      const matchingDeliveries = await client.query<{
        id: string
        recipient_email: string
        status: EmailDeliveryStatus
        outbox_event_id: string | null
      }>(
        `
        SELECT id, recipient_email, status, outbox_event_id
        FROM email_deliveries
        WHERE external_message_id = $1
          AND provider = $2
        FOR UPDATE
        `,
        [input.externalMessageId, input.provider],
      )

      if (matchingDeliveries.rows.length === 0) {
        // Defer processing until the worker persists external_message_id on email_deliveries.
        await client.query("COMMIT")
        return { duplicate: wasExisting, deliveryStatus: null }
      }

      let resultingStatus: EmailDeliveryStatus = input.deliveryStatus
      for (const row of matchingDeliveries.rows) {
        resultingStatus = await applyEmailDeliveryTransition(client, {
          deliveryId: row.id,
          currentStatus: row.status,
          outboxEventId: row.outbox_event_id,
          nextStatus: input.deliveryStatus,
          reason: input.reason,
        })
        await upsertSuppressionForDelivery(client, {
          recipientEmail: row.recipient_email,
          status: input.deliveryStatus,
          provider: input.provider,
          sourceEventId: input.externalEventId,
          reason: input.reason,
        })
      }

      await client.query(
        `
        UPDATE webhook_events
        SET status = 'processed'::"WebhookStatus",
            processed_at = NOW()
        WHERE id = $1::uuid
        `,
        [webhookId],
      )

      await client.query(
        `
        INSERT INTO audit_events (id, action, resource_type, resource_id, metadata)
        VALUES ($1::uuid, 'communications.email_webhook_processed', 'email_delivery', $2, $3::jsonb)
        `,
        [
          crypto.randomUUID(),
          input.externalMessageId,
          JSON.stringify({
            provider: input.provider,
            eventType: input.eventType,
            deliveryStatus: resultingStatus,
          }),
        ],
      )

      await client.query("COMMIT")
      return { duplicate: false, deliveryStatus: resultingStatus }
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }
}
