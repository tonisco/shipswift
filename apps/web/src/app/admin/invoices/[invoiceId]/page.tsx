import { PortalInvoiceDetailPage } from "@/components/portal-documents-billing-routes"

export default function AdminInvoiceDetailRoute({
  params,
}: {
  readonly params: Promise<{ invoiceId: string }>
}) {
  return <PortalInvoiceDetailPage portal="admin" params={params} />
}
