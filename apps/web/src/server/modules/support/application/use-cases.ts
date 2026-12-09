import {
  type ActorSessionContext,
  assertSessionAssured,
  findActiveMembership,
  isStaffAssignedToCompany,
} from "../../identity/domain/access"
import { AuthorizationError, NotFoundError, ValidationError } from "../../identity/domain/errors"
import {
  assertCanAccessSupportTicket,
  generateSupportReference,
  isSupportStaffActor,
  projectSupportTicketForActor,
  type SupportTicketStatus,
  type SupportTicketView,
} from "../domain/support"
import type { SupportListCursor, SupportRepository } from "./ports"

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id }), "utf8").toString(
    "base64url",
  )
}

function decodeCursor(raw: string): SupportListCursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      createdAt?: string
      id?: string
    }
    if (!parsed || typeof parsed.createdAt !== "string" || typeof parsed.id !== "string") {
      throw new Error("bad")
    }
    const createdAt = new Date(parsed.createdAt)
    if (Number.isNaN(createdAt.getTime()) || parsed.id.length === 0) {
      throw new Error("bad")
    }
    return { createdAt, id: parsed.id }
  } catch {
    throw new ValidationError("Invalid pagination cursor.")
  }
}

function resolveSupportScope(actor: ActorSessionContext | null): {
  readonly assured: ActorSessionContext
  readonly isStaff: boolean
  readonly companyIds: readonly string[]
} {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole === "config_admin") {
    throw new AuthorizationError("Config administrators cannot access support tickets.")
  }
  const isStaff = isSupportStaffActor(assured)
  const companyIds = isStaff
    ? [...assured.staffAssignedCompanyIds]
    : assured.activeCompanyId
      ? [assured.activeCompanyId]
      : assured.memberships.filter((m) => m.status === "active").map((m) => m.companyId)

  return { assured, isStaff, companyIds }
}

export async function createSupportTicketForActor(
  repo: SupportRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly companyId?: string
    readonly shipmentId?: string | null
    readonly invoiceId?: string | null
    readonly subject: string
    readonly message: string
  },
  context: { readonly requestId: string },
): Promise<SupportTicketView> {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole === "config_admin") {
    throw new AuthorizationError("Config administrators cannot create support tickets.")
  }

  const isStaff = isSupportStaffActor(assured)
  const targetCompanyId =
    input.companyId ??
    assured.activeCompanyId ??
    assured.memberships.find((m) => m.status === "active")?.companyId

  if (!targetCompanyId) {
    throw new ValidationError("Select a company before opening a support ticket.")
  }

  if (isStaff) {
    if (!isStaffAssignedToCompany(assured, targetCompanyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
  } else if (!findActiveMembership(assured, targetCompanyId)) {
    throw new AuthorizationError("You do not have active membership in the target company.")
  }

  const ticket = await repo.createTicketAtomic({
    reference: generateSupportReference(),
    companyId: targetCompanyId,
    shipmentId: input.shipmentId ?? null,
    invoiceId: input.invoiceId ?? null,
    subject: input.subject.trim(),
    message: input.message.trim(),
    isStaffAuthor: isStaff,
    actorId: assured.userId,
    requestId: context.requestId,
  })

  return projectSupportTicketForActor(ticket, assured)
}

export async function listSupportTicketsForActor(
  repo: SupportRepository,
  actor: ActorSessionContext | null,
  query: {
    readonly status?: SupportTicketStatus
    readonly search?: string
    readonly limit?: number
    readonly cursor?: string
  },
): Promise<{ readonly items: readonly SupportTicketView[]; readonly nextCursor: string | null }> {
  const scope = resolveSupportScope(actor)
  if (scope.companyIds.length === 0) {
    return { items: [], nextCursor: null }
  }

  const limit = Math.min(Math.max(query.limit ?? 20, 1), 100)
  const cursor = query.cursor ? decodeCursor(query.cursor) : null
  const result = await repo.listTicketsForScope({
    companyIds: scope.companyIds,
    isStaff: scope.isStaff,
    status: query.status,
    search: query.search?.trim() || undefined,
    limit,
    cursor,
  })

  const projected = result.items.map((ticket) =>
    projectSupportTicketForActor(ticket, scope.assured),
  )
  const last = result.items.at(-1)
  return {
    items: projected,
    nextCursor: result.nextCursor && last ? encodeCursor(last.createdAt, last.id) : null,
  }
}

export async function getSupportTicketForActor(
  repo: SupportRepository,
  actor: ActorSessionContext | null,
  ticketId: string,
): Promise<SupportTicketView> {
  const assured = assertSessionAssured(actor)
  const ticket = await repo.findTicketById(ticketId)
  if (!ticket) {
    throw new NotFoundError("Support ticket not found.")
  }
  return projectSupportTicketForActor(ticket, assured)
}

export async function addSupportMessageForActor(
  repo: SupportRepository,
  actor: ActorSessionContext | null,
  ticketId: string,
  input: {
    readonly body: string
    readonly isInternal?: boolean
  },
  context: { readonly requestId: string },
): Promise<SupportTicketView> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findTicketById(ticketId)
  if (!existing) {
    throw new NotFoundError("Support ticket not found.")
  }
  assertCanAccessSupportTicket(existing, assured)

  const isStaff = isSupportStaffActor(assured)
  const isInternal = Boolean(input.isInternal)
  if (isInternal && !isStaff) {
    throw new AuthorizationError("Only assigned staff can record internal support notes.")
  }

  const updated = await repo.addMessageAtomic({
    ticketId,
    body: input.body.trim(),
    isInternal,
    isStaffAuthor: isStaff,
    actorId: assured.userId,
    requestId: context.requestId,
  })

  return projectSupportTicketForActor(updated, assured)
}

export async function updateSupportTicketForStaff(
  repo: SupportRepository,
  actor: ActorSessionContext | null,
  ticketId: string,
  input: {
    readonly status?: SupportTicketStatus
    readonly assignedStaffId?: string | null
  },
  context: { readonly requestId: string },
): Promise<SupportTicketView> {
  const assured = assertSessionAssured(actor)
  if (!isSupportStaffActor(assured)) {
    throw new AuthorizationError("Assigned operations or finance staff permission is required.")
  }

  const existing = await repo.findTicketById(ticketId)
  if (!existing) {
    throw new NotFoundError("Support ticket not found.")
  }
  if (!isStaffAssignedToCompany(assured, existing.companyId)) {
    throw new AuthorizationError("You are not assigned to this customer company.")
  }

  if (input.status === undefined && input.assignedStaffId === undefined) {
    throw new ValidationError("Provide a ticket status or assignee update.")
  }

  const updated = await repo.updateTicketAtomic({
    ticketId,
    status: input.status,
    assignedStaffId: input.assignedStaffId,
    actorId: assured.userId,
    requestId: context.requestId,
  })

  return projectSupportTicketForActor(updated, assured)
}

export async function getSupportDashboardSummaryForActor(
  repo: SupportRepository,
  actor: ActorSessionContext | null,
): Promise<{ readonly openTickets: number }> {
  if (!actor || actor.staffRole === "config_admin") {
    return { openTickets: 0 }
  }
  const assured = assertSessionAssured(actor)
  const isStaff = isSupportStaffActor(assured)
  if (!isStaff && assured.staffRole !== "none") {
    throw new AuthorizationError("This staff role cannot access support tickets.")
  }
  const companyIds = isStaff
    ? [...assured.staffAssignedCompanyIds]
    : assured.activeCompanyId
      ? [assured.activeCompanyId]
      : assured.memberships.filter((m) => m.status === "active").map((m) => m.companyId)
  if (companyIds.length === 0) {
    return { openTickets: 0 }
  }
  const openTickets = await repo.countOpenTicketsForScope({ companyIds, isStaff })
  return { openTickets }
}
