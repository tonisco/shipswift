import { PortalPaymentPendingPage } from "@/components/portal-payments-routes"

export default function ClientPaymentPendingPage(props: {
  readonly params: Promise<{ paymentId: string }>
}) {
  return <PortalPaymentPendingPage portal="client" params={props.params} />
}
