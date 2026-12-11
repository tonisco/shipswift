import { PortalInvoiceDisputesPage } from "@/components/portal-documents-billing-routes"

export default function AdminInvoiceDisputesRoute({
  searchParams,
}: {
  readonly searchParams: Promise<{ invoiceId?: string }>
}) {
  return <PortalInvoiceDisputesPage portal="admin" searchParams={searchParams} />
}
