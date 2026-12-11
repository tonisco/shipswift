import { PortalInvoiceDetailPage } from "@/components/portal-documents-billing-routes"

export default function ClientInvoiceDetailRoute({
  params,
}: {
  readonly params: Promise<{ invoiceId: string }>
}) {
  return <PortalInvoiceDetailPage portal="client" params={params} />
}
