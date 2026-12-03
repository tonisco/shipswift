import { PortalBookingChangePage } from "@/components/portal-fulfilment-routes"

export default function AdminBookingCancellationRoute({
  params,
}: {
  readonly params: Promise<{ bookingId: string }>
}) {
  return <PortalBookingChangePage portal="admin" params={params} type="cancellation" />
}
