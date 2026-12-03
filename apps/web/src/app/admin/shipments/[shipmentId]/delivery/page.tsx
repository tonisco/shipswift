import { PortalShipmentDeliveryPage } from "@/components/portal-fulfilment-routes"

export default function AdminShipmentDeliveryRoute({
  params,
}: {
  readonly params: Promise<{ shipmentId: string }>
}) {
  return <PortalShipmentDeliveryPage portal="admin" params={params} />
}
