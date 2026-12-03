import { PortalPickupDetailPage } from "@/components/portal-fulfilment-routes"

export default function ClientPickupDetailRoute({
  params,
}: {
  readonly params: Promise<{ pickupId: string }>
}) {
  return <PortalPickupDetailPage portal="client" params={params} />
}
