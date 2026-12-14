import { PortalPaymentFailedPage } from "@/components/portal-payments-routes"

export default function ClientPaymentFailedPage(props: {
  readonly params: Promise<{ paymentId: string }>
}) {
  return <PortalPaymentFailedPage portal="client" params={props.params} />
}
