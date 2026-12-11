import { PortalDocumentDetailPage } from "@/components/portal-documents-billing-routes"

export default function ClientDocumentDetailRoute({
  params,
}: {
  readonly params: Promise<{ documentId: string }>
}) {
  return <PortalDocumentDetailPage portal="client" params={params} />
}
