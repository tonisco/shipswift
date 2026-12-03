import { PortalBookingChangePage } from "@/components/portal-fulfilment-routes"

export default function ClientBookingAmendmentRoute({
  params,
}: {
  readonly params: Promise<{ bookingId: string }>
}) {
  return <PortalBookingChangePage portal="client" params={params} type="amendment" />
}
