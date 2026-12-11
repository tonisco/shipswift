import { PortalDocumentUploadPage } from "@/components/portal-documents-billing-routes"

export default function ClientDocumentUploadRoute({
  searchParams,
}: {
  readonly searchParams: Promise<{
    companyId?: string
    shipmentId?: string
    bookingId?: string
    invoiceId?: string
    claimId?: string
    ticketId?: string
  }>
}) {
  return <PortalDocumentUploadPage portal="client" searchParams={searchParams} />
}
