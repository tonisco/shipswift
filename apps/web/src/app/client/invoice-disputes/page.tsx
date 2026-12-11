import { PortalInvoiceDisputesPage } from "@/components/portal-documents-billing-routes"

export default function ClientInvoiceDisputesRoute({
  searchParams,
}: {
  readonly searchParams: Promise<{ invoiceId?: string }>
}) {
  return <PortalInvoiceDisputesPage portal="client" searchParams={searchParams} />
}
