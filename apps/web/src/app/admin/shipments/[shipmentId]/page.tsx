import { PortalShipmentDetailPage } from "@/components/portal-fulfilment-routes"

export default function AdminShipmentDetailRoute({
  params,
}: {
  readonly params: Promise<{ shipmentId: string }>
}) {
  return <PortalShipmentDetailPage portal="admin" params={params} />
}
