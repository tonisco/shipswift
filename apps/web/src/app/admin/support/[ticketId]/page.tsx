import { PortalSupportTicketDetailPage } from "@/components/portal-documents-billing-routes"

export default function AdminSupportTicketDetailRoute({
  params,
}: {
  readonly params: Promise<{ ticketId: string }>
}) {
  return <PortalSupportTicketDetailPage portal="admin" params={params} />
}
