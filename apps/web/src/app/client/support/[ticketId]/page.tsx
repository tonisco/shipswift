import { PortalSupportTicketDetailPage } from "@/components/portal-documents-billing-routes"

export default function ClientSupportTicketDetailRoute({
  params,
}: {
  readonly params: Promise<{ ticketId: string }>
}) {
  return <PortalSupportTicketDetailPage portal="client" params={params} />
}
