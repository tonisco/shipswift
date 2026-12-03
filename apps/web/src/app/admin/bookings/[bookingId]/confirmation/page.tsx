import { PortalBookingConfirmationPage } from "@/components/portal-fulfilment-routes"

export default function AdminBookingConfirmationRoute({
  params,
}: {
  readonly params: Promise<{ bookingId: string }>
}) {
  return <PortalBookingConfirmationPage portal="admin" params={params} />
}
