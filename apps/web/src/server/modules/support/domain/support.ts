import { randomBytes } from "node:crypto"

import {
  type ActorSessionContext,
  findActiveMembership,
  isStaffAssignedToCompany,
} from "../../identity/domain/access"
import { AuthorizationError } from "../../identity/domain/errors"

export type SupportTicketStatus = "open" | "in_progress" | "waiting_on_customer" | "resolved"

export const SUPPORT_EVENT_TYPES = {
  NOTIFY_TICKET_CREATED: "support.notify_ticket_created",
  NOTIFY_TICKET_UPDATED: "support.notify_ticket_updated",
} as const

export interface SupportMessageInternal {
  readonly id: string
  readonly ticketId: string
  readonly authorId: string
  readonly authorName: string
  readonly isInternal: boolean
  readonly body: string
  readonly createdAt: Date
}

export interface SupportTicketInternal {
  readonly id: string
  readonly reference: string
  readonly companyId: string
  readonly companyName: string
  readonly companyPrimaryEmail: string | null
  readonly shipmentId: string | null
  readonly shipmentReference: string | null
  readonly invoiceId: string | null
  readonly invoiceNumber: string | null
  readonly subject: string
  readonly status: SupportTicketStatus
  readonly assignedStaffId: string | null
  readonly assignedStaffName: string | null
  readonly createdById: string
  readonly createdByName: string
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly messages: readonly SupportMessageInternal[]
}

export interface SupportTicketView {
  readonly id: string
  readonly reference: string
  readonly companyId: string
  readonly companyName: string
  readonly shipmentId: string | null
  readonly shipmentReference: string | null
  readonly invoiceId: string | null
  readonly invoiceNumber: string | null
  readonly subject: string
  readonly status: SupportTicketStatus
  readonly assignedStaffId: string | null
  readonly assignedStaffName: string | null
  readonly createdById: string
  readonly createdByName: string
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly messages: readonly SupportMessageInternal[]
}

export function generateSupportReference(prefix = "SUP"): string {
  return `${prefix}-${randomBytes(4).toString("hex").toUpperCase()}`
}

export function isSupportStaffActor(actor: ActorSessionContext): boolean {
  return actor.staffRole === "operations" || actor.staffRole === "finance"
}

export function assertCanAccessSupportTicket(
  ticket: SupportTicketInternal,
  actor: ActorSessionContext,
): void {
  if (actor.staffRole === "config_admin") {
    throw new AuthorizationError("Config administrators cannot access support tickets.")
  }

  if (isSupportStaffActor(actor)) {
    if (!isStaffAssignedToCompany(actor, ticket.companyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
    return
  }

  if (!findActiveMembership(actor, ticket.companyId)) {
    throw new AuthorizationError("You do not have access to this support ticket.")
  }
}

export function projectSupportTicketForActor(
  ticket: SupportTicketInternal,
  actor: ActorSessionContext,
): SupportTicketView {
  assertCanAccessSupportTicket(ticket, actor)
  const canViewInternal = isSupportStaffActor(actor)

  return {
    id: ticket.id,
    reference: ticket.reference,
    companyId: ticket.companyId,
    companyName: ticket.companyName,
    shipmentId: ticket.shipmentId,
    shipmentReference: ticket.shipmentReference,
    invoiceId: ticket.invoiceId,
    invoiceNumber: ticket.invoiceNumber,
    subject: ticket.subject,
    status: ticket.status,
    assignedStaffId: ticket.assignedStaffId,
    assignedStaffName: ticket.assignedStaffName,
    createdById: ticket.createdById,
    createdByName: ticket.createdByName,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    messages: canViewInternal ? ticket.messages : ticket.messages.filter((m) => !m.isInternal),
  }
}
