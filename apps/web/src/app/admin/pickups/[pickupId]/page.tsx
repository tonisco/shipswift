import { PortalPickupDetailPage } from "@/components/portal-fulfilment-routes"

export default function AdminPickupDetailRoute({
  params,
}: {
  readonly params: Promise<{ pickupId: string }>
}) {
  return <PortalPickupDetailPage portal="admin" params={params} />
}
