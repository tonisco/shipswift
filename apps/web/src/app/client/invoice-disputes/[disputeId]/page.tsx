import { PortalInvoiceDisputeDetailPage } from "@/components/portal-documents-billing-routes"

export default function ClientInvoiceDisputeDetailRoute({
  params,
}: {
  readonly params: Promise<{ disputeId: string }>
}) {
  return <PortalInvoiceDisputeDetailPage portal="client" params={params} />
}
