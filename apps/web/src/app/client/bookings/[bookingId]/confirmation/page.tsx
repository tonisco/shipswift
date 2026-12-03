import { PortalBookingConfirmationPage } from "@/components/portal-fulfilment-routes"

export default function ClientBookingConfirmationRoute({
  params,
}: {
  readonly params: Promise<{ bookingId: string }>
}) {
  return <PortalBookingConfirmationPage portal="client" params={params} />
}
