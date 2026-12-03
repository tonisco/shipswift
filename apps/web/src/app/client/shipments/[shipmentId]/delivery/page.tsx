import { PortalShipmentDeliveryPage } from "@/components/portal-fulfilment-routes"

export default function ClientShipmentDeliveryRoute({
  params,
}: {
  readonly params: Promise<{ shipmentId: string }>
}) {
  return <PortalShipmentDeliveryPage portal="client" params={params} />
}
