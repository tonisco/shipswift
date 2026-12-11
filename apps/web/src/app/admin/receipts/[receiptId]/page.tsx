import { PortalReceiptDetailPage } from "@/components/portal-documents-billing-routes"

export default function AdminReceiptDetailRoute({
  params,
}: {
  readonly params: Promise<{ receiptId: string }>
}) {
  return <PortalReceiptDetailPage portal="admin" params={params} />
}
