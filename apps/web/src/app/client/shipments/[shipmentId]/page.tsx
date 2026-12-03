import { PortalShipmentDetailPage } from "@/components/portal-fulfilment-routes"

export default function ClientShipmentDetailRoute({
  params,
}: {
  readonly params: Promise<{ shipmentId: string }>
}) {
  return <PortalShipmentDetailPage portal="client" params={params} />
}
