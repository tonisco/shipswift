import { PortalDocumentsPage } from "@/components/portal-documents-billing-routes"

export default function ClientDocumentsRoute({
  searchParams,
}: {
  readonly searchParams: Promise<{ q?: string; reviewStatus?: string; category?: string }>
}) {
  return <PortalDocumentsPage portal="client" searchParams={searchParams} />
}
