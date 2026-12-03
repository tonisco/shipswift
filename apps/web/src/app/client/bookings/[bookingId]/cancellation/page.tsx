import { PortalBookingChangePage } from "@/components/portal-fulfilment-routes"

export default function ClientBookingCancellationRoute({
  params,
}: {
  readonly params: Promise<{ bookingId: string }>
}) {
  return <PortalBookingChangePage portal="client" params={params} type="cancellation" />
}
