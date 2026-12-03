import { AdminShipmentUpdatePage } from "@/components/portal-fulfilment-routes"

export default function AdminShipmentUpdateRoute({
  params,
}: {
  readonly params: Promise<{ shipmentId: string }>
}) {
  return <AdminShipmentUpdatePage params={params} />
}
