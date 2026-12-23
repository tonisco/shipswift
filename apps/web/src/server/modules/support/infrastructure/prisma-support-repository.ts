import type { Prisma } from "@/generated/prisma/client"
import { getPrismaClient } from "@/server/infrastructure/prisma"

import { ConflictError, NotFoundError } from "../../identity/domain/errors"
import type { SupportListCursor, SupportRepository } from "../application/ports"
import {
  SUPPORT_EVENT_TYPES,
  type SupportTicketInternal,
  type SupportTicketStatus,
} from "../domain/support"

const ticketInclude = {
  company: { select: { name: true, primaryEmail: true } },
  shipment: { select: { reference: true } },
  invoice: { select: { invoiceNumber: true } },
  assignedStaff: { select: { name: true } },
  createdBy: { select: { name: true } },
  messages: {
    include: { author: { select: { name: true } } },
    orderBy: [{ createdAt: "asc" as const }],
  },
} satisfies Prisma.SupportTicketInclude

type TicketWithIncludes = Prisma.SupportTicketGetPayload<{ include: typeof ticketInclude }>

function mapTicket(ticket: TicketWithIncludes): SupportTicketInternal {
  return {
    id: ticket.id,
    reference: ticket.reference,
    companyId: ticket.companyId,
    companyName: ticket.company.name,
    companyPrimaryEmail: ticket.company.primaryEmail,
    shipmentId: ticket.shipmentId,
    shipmentReference: ticket.shipment?.reference ?? null,
    invoiceId: ticket.invoiceId,
    invoiceNumber: ticket.invoice?.invoiceNumber ?? null,
    subject: ticket.subject,
    status: ticket.status,
    assignedStaffId: ticket.assignedStaffId,
    assignedStaffName: ticket.assignedStaff?.name ?? null,
    createdById: ticket.createdById,
    createdByName: ticket.createdBy.name,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    messages: ticket.messages.map((message) => ({
      id: message.id,
      ticketId: message.ticketId,
      authorId: message.authorId,
      authorName: message.author.name,
      isInternal: message.isInternal,
      body: message.body,
      createdAt: message.createdAt,
    })),
  }
}

async function resolveSupportRecipient(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<{ readonly email: string; readonly userIds: readonly string[] }> {
  const [company, members] = await Promise.all([
    tx.company.findUnique({ where: { id: companyId }, select: { primaryEmail: true } }),
    tx.companyMembership.findMany({
      where: { companyId, status: "active" },
      select: { userId: true },
    }),
  ])
  return {
    email: company?.primaryEmail ?? "operations@shipswift.example",
    userIds: Array.from(new Set(members.map((m) => m.userId))),
  }
}

export class PrismaSupportRepository implements SupportRepository {
  async createTicketAtomic(input: {
    readonly reference: string
    readonly companyId: string
    readonly shipmentId: string | null
    readonly invoiceId: string | null
    readonly subject: string
    readonly message: string
    readonly isStaffAuthor: boolean
    readonly actorId: string
    readonly requestId: string
  }): Promise<SupportTicketInternal> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const company = await tx.company.findUnique({
        where: { id: input.companyId },
        select: { id: true, name: true, primaryEmail: true },
      })
      if (!company) {
        throw new NotFoundError("Customer company not found.")
      }

      if (input.shipmentId) {
        const shipment = await tx.shipment.findUnique({
          where: { id: input.shipmentId },
          select: { id: true, companyId: true },
        })
        if (!shipment || shipment.companyId !== input.companyId) {
          throw new ConflictError("Selected shipment does not belong to the customer company.")
        }
      }

      if (input.invoiceId) {
        const invoice = await tx.invoice.findUnique({
          where: { id: input.invoiceId },
          select: { id: true, companyId: true },
        })
        if (!invoice || invoice.companyId !== input.companyId) {
          throw new ConflictError("Selected invoice does not belong to the customer company.")
        }
      }

      const created = await tx.supportTicket.create({
        data: {
          reference: input.reference,
          companyId: input.companyId,
          shipmentId: input.shipmentId,
          invoiceId: input.invoiceId,
          subject: input.subject,
          status: input.isStaffAuthor ? "in_progress" : "open",
          assignedStaffId: input.isStaffAuthor ? input.actorId : null,
          createdById: input.actorId,
          messages: {
            create: {
              authorId: input.actorId,
              isInternal: false,
              body: input.message,
            },
          },
        },
        include: ticketInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "support.ticket_created",
          resourceType: "support_ticket",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            reference: created.reference,
            shipmentId: input.shipmentId,
            invoiceId: input.invoiceId,
          },
        },
      })

      const recipient = await resolveSupportRecipient(tx, input.companyId)
      if (recipient.userIds.length > 0) {
        await tx.notification.createMany({
          data: recipient.userIds.map((userId) => ({
            userId,
            companyId: input.companyId,
            title: `Support ticket opened: ${created.reference}`,
            body: created.subject,
            resourceType: "support_ticket",
            resourceId: created.id,
            reference: created.reference,
          })),
        })
      }

      await tx.outboxEvent.create({
        data: {
          eventType: SUPPORT_EVENT_TYPES.NOTIFY_TICKET_CREATED,
          aggregateType: "support_ticket",
          aggregateId: created.id,
          payload: {
            ticketId: created.id,
            reference: created.reference,
            subject: created.subject,
            customerEmail: recipient.email,
            companyName: company.name,
          },
        },
      })

      return mapTicket(created)
    })
  }

  async listTicketsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly status?: SupportTicketStatus
    readonly search?: string
    readonly limit: number
    readonly cursor?: SupportListCursor | null
  }): Promise<{
    readonly items: readonly SupportTicketInternal[]
    readonly nextCursor: string | null
  }> {
    const prisma = getPrismaClient()
    const filters: Prisma.SupportTicketWhereInput[] = [{ companyId: { in: [...input.companyIds] } }]
    if (input.status) {
      filters.push({ status: input.status })
    }
    if (input.search) {
      filters.push({
        OR: [
          { reference: { contains: input.search, mode: "insensitive" } },
          { subject: { contains: input.search, mode: "insensitive" } },
          { company: { name: { contains: input.search, mode: "insensitive" } } },
        ],
      })
    }
    if (input.cursor) {
      filters.push({
        OR: [
          { createdAt: { lt: input.cursor.createdAt } },
          { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
        ],
      })
    }

    const rows = await prisma.supportTicket.findMany({
      where: { AND: filters },
      include: ticketInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const mapped = pageRows.map(mapTicket)
    const last = mapped.at(-1)
    return {
      items: mapped,
      nextCursor: hasMore && last ? last.id : null,
    }
  }

  async findTicketById(ticketId: string): Promise<SupportTicketInternal | null> {
    const prisma = getPrismaClient()
    const row = await prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: ticketInclude,
    })
    return row ? mapTicket(row) : null
  }

  async addMessageAtomic(input: {
    readonly ticketId: string
    readonly body: string
    readonly isInternal: boolean
    readonly isStaffAuthor: boolean
    readonly actorId: string
    readonly requestId: string
  }): Promise<SupportTicketInternal> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const existing = await tx.supportTicket.findUnique({
        where: { id: input.ticketId },
        include: { company: { select: { name: true, primaryEmail: true } } },
      })
      if (!existing) {
        throw new NotFoundError("Support ticket not found.")
      }

      await tx.supportMessage.create({
        data: {
          ticketId: existing.id,
          authorId: input.actorId,
          isInternal: input.isInternal,
          body: input.body,
        },
      })

      const nextStatus: SupportTicketStatus = input.isInternal
        ? existing.status
        : input.isStaffAuthor
          ? existing.status === "open"
            ? "in_progress"
            : existing.status
          : existing.status === "resolved" || existing.status === "waiting_on_customer"
            ? "open"
            : existing.status

      const updated = await tx.supportTicket.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          assignedStaffId:
            input.isStaffAuthor && !existing.assignedStaffId
              ? input.actorId
              : existing.assignedStaffId,
        },
        include: ticketInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: existing.companyId,
          actorId: input.actorId,
          action: input.isInternal ? "support.internal_note_added" : "support.message_added",
          resourceType: "support_ticket",
          resourceId: existing.id,
          requestId: input.requestId,
          metadata: {
            reference: existing.reference,
            isInternal: input.isInternal,
            status: nextStatus,
          },
        },
      })

      if (!input.isInternal) {
        const recipient = await resolveSupportRecipient(tx, existing.companyId)
        if (recipient.userIds.length > 0) {
          await tx.notification.createMany({
            data: recipient.userIds.map((userId) => ({
              userId,
              companyId: existing.companyId,
              title: `Support ticket reply: ${existing.reference}`,
              body: existing.subject,
              resourceType: "support_ticket",
              resourceId: existing.id,
              reference: existing.reference,
            })),
          })
        }

        await tx.outboxEvent.create({
          data: {
            eventType: SUPPORT_EVENT_TYPES.NOTIFY_TICKET_UPDATED,
            aggregateType: "support_ticket",
            aggregateId: existing.id,
            payload: {
              ticketId: existing.id,
              reference: existing.reference,
              subject: existing.subject,
              status: nextStatus,
              customerEmail: recipient.email,
              companyName: existing.company.name,
            },
          },
        })
      }

      return mapTicket(updated)
    })
  }

  async updateTicketAtomic(input: {
    readonly ticketId: string
    readonly status?: SupportTicketStatus
    readonly assignedStaffId?: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<SupportTicketInternal> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const existing = await tx.supportTicket.findUnique({
        where: { id: input.ticketId },
        include: { company: { select: { name: true, primaryEmail: true } } },
      })
      if (!existing) {
        throw new NotFoundError("Support ticket not found.")
      }

      if (input.assignedStaffId) {
        const staffUser = await tx.user.findUnique({
          where: { id: input.assignedStaffId },
          select: { id: true, staffRole: true },
        })
        if (
          !staffUser ||
          (staffUser.staffRole !== "operations" && staffUser.staffRole !== "finance")
        ) {
          throw new ConflictError("Assigned user must be operations or finance staff.")
        }
        const assignment = await tx.staffAssignment.findUnique({
          where: {
            userId_companyId: {
              userId: input.assignedStaffId,
              companyId: existing.companyId,
            },
          },
          select: { id: true },
        })
        if (!assignment) {
          throw new ConflictError(
            "Assigned staff member is not assigned to this customer company.",
            "staff_not_assigned_to_company",
          )
        }
      }

      const updated = await tx.supportTicket.update({
        where: { id: existing.id },
        data: {
          status: input.status ?? existing.status,
          assignedStaffId:
            input.assignedStaffId === undefined ? existing.assignedStaffId : input.assignedStaffId,
        },
        include: ticketInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: existing.companyId,
          actorId: input.actorId,
          action: "support.ticket_updated",
          resourceType: "support_ticket",
          resourceId: existing.id,
          requestId: input.requestId,
          metadata: {
            reference: existing.reference,
            status: updated.status,
            assignedStaffId: updated.assignedStaffId,
          },
        },
      })

      if (input.status && input.status !== existing.status) {
        const recipient = await resolveSupportRecipient(tx, existing.companyId)
        if (recipient.userIds.length > 0) {
          await tx.notification.createMany({
            data: recipient.userIds.map((userId) => ({
              userId,
              companyId: existing.companyId,
              title: `Support ticket ${updated.status.replace(/_/g, " ")}: ${existing.reference}`,
              body: existing.subject,
              resourceType: "support_ticket",
              resourceId: existing.id,
              reference: existing.reference,
            })),
          })
        }

        await tx.outboxEvent.create({
          data: {
            eventType: SUPPORT_EVENT_TYPES.NOTIFY_TICKET_UPDATED,
            aggregateType: "support_ticket",
            aggregateId: existing.id,
            payload: {
              ticketId: existing.id,
              reference: existing.reference,
              subject: existing.subject,
              status: updated.status,
              customerEmail: recipient.email,
              companyName: existing.company.name,
            },
          },
        })
      }

      return mapTicket(updated)
    })
  }

  async countOpenTicketsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
  }): Promise<number> {
    const prisma = getPrismaClient()
    if (input.companyIds.length === 0) return 0
    return prisma.supportTicket.count({
      where: {
        companyId: { in: [...input.companyIds] },
        status: { not: "resolved" },
      },
    })
  }
}
