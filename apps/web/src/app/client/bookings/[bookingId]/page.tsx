import { PortalBookingDetailPage } from "@/components/portal-fulfilment-routes"

export default function ClientBookingDetailRoute({
  params,
}: {
  readonly params: Promise<{ bookingId: string }>
}) {
  return <PortalBookingDetailPage portal="client" params={params} />
}
