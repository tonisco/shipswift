import { PortalDocumentDetailPage } from "@/components/portal-documents-billing-routes"

export default function AdminDocumentDetailRoute({
  params,
}: {
  readonly params: Promise<{ documentId: string }>
}) {
  return <PortalDocumentDetailPage portal="admin" params={params} />
}
