import type { SupportTicketInternal, SupportTicketStatus } from "../domain/support"

export interface SupportListCursor {
  readonly createdAt: Date
  readonly id: string
}

export interface SupportRepository {
  createTicketAtomic(input: {
    readonly reference: string
    readonly companyId: string
    readonly shipmentId: string | null
    readonly invoiceId: string | null
    readonly subject: string
    readonly message: string
    readonly isStaffAuthor: boolean
    readonly actorId: string
    readonly requestId: string
  }): Promise<SupportTicketInternal>

  listTicketsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly status?: SupportTicketStatus
    readonly search?: string
    readonly limit: number
    readonly cursor?: SupportListCursor | null
  }): Promise<{
    readonly items: readonly SupportTicketInternal[]
    readonly nextCursor: string | null
  }>

  findTicketById(ticketId: string): Promise<SupportTicketInternal | null>

  addMessageAtomic(input: {
    readonly ticketId: string
    readonly body: string
    readonly isInternal: boolean
    readonly isStaffAuthor: boolean
    readonly actorId: string
    readonly requestId: string
  }): Promise<SupportTicketInternal>

  updateTicketAtomic(input: {
    readonly ticketId: string
    readonly status?: SupportTicketStatus
    readonly assignedStaffId?: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<SupportTicketInternal>

  countOpenTicketsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
  }): Promise<number>
}
