import { PortalReceiptDetailPage } from "@/components/portal-documents-billing-routes"

export default function ClientReceiptDetailRoute({
  params,
}: {
  readonly params: Promise<{ receiptId: string }>
}) {
  return <PortalReceiptDetailPage portal="client" params={params} />
}
