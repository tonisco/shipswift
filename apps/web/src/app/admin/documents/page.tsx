import { PortalDocumentsPage } from "@/components/portal-documents-billing-routes"

export default function AdminDocumentsRoute({
  searchParams,
}: {
  readonly searchParams: Promise<{ q?: string; reviewStatus?: string; category?: string }>
}) {
  return <PortalDocumentsPage portal="admin" searchParams={searchParams} />
}
