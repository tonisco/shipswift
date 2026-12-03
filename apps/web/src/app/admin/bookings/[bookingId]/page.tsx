import { PortalBookingDetailPage } from "@/components/portal-fulfilment-routes"

export default function AdminBookingDetailRoute({
  params,
}: {
  readonly params: Promise<{ bookingId: string }>
}) {
  return <PortalBookingDetailPage portal="admin" params={params} />
}
