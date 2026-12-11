import { PortalDocumentUploadPage } from "@/components/portal-documents-billing-routes"

export default function AdminDocumentUploadRoute({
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
  return <PortalDocumentUploadPage portal="admin" searchParams={searchParams} />
}
