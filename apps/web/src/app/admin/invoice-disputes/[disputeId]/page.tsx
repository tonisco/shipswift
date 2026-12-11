import { PortalInvoiceDisputeDetailPage } from "@/components/portal-documents-billing-routes"

export default function AdminInvoiceDisputeDetailRoute({
  params,
}: {
  readonly params: Promise<{ disputeId: string }>
}) {
  return <PortalInvoiceDisputeDetailPage portal="admin" params={params} />
}
