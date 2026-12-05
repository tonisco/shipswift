import { randomUUID } from "node:crypto"

import { getPgPool } from "../infrastructure/db"
import { PgOutboxStore } from "../infrastructure/pg-outbox-store"
import type { FailedOutboxJobView } from "../jobs/ports"
import { type ActorSessionContext, assertSessionAssured } from "../modules/identity/domain/access"
import {
  AuthorizationError,
  NotFoundError,
  ValidationError,
} from "../modules/identity/domain/errors"

function decodeJobCursor(raw: string): { readonly createdAt: Date; readonly id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      createdAt?: string
      id?: string
    }
    if (!parsed || typeof parsed.createdAt !== "string" || typeof parsed.id !== "string") {
      throw new Error("Invalid cursor")
    }
    const createdAt = new Date(parsed.createdAt)
    if (Number.isNaN(createdAt.getTime()) || parsed.id.length === 0) {
      throw new Error("Invalid cursor date")
    }
    return { createdAt, id: parsed.id }
  } catch {
    throw new ValidationError("Invalid pagination cursor.")
  }
}

function assertStaffJobsAccess(actor: ActorSessionContext | null): ActorSessionContext {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "operations" && assured.staffRole !== "config_admin") {
    throw new AuthorizationError(
      "Operations or configuration staff permission with verified 2FA is required to inspect failed jobs.",
    )
  }
  return assured
}

export async function listFailedJobsForStaff(
  actor: ActorSessionContext | null,
  options: { readonly limit?: number; readonly cursor?: string | null } = {},
): Promise<{
  readonly items: readonly FailedOutboxJobView[]
  readonly nextCursor: string | null
}> {
  assertStaffJobsAccess(actor)
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeJobCursor(options.cursor) : null
  const store = new PgOutboxStore()
  return store.listFailed({ limit, cursor })
}

export async function replayFailedJobForStaff(
  actor: ActorSessionContext | null,
  jobId: string,
  requestId: string,
): Promise<FailedOutboxJobView> {
  const staff = assertStaffJobsAccess(actor)
  const store = new PgOutboxStore()
  const replayed = await store.replayFailed(jobId)
  if (!replayed) {
    throw new NotFoundError("Failed background job not found.")
  }

  const pool = getPgPool()
  if (pool) {
    await pool.query(
      `
      INSERT INTO audit_events (id, actor_id, action, resource_type, resource_id, request_id, metadata)
      VALUES ($1::uuid, $2, 'system.outbox_job_replayed', 'outbox_event', $3, $4, $5::jsonb)
      `,
      [
        randomUUID(),
        staff.userId,
        replayed.id,
        requestId,
        JSON.stringify({
          eventType: replayed.eventType,
          aggregateType: replayed.aggregateType,
          aggregateId: replayed.aggregateId,
        }),
      ],
    )
  }

  return replayed
}
