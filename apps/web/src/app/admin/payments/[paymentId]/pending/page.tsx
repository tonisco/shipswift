import { PortalPaymentPendingPage } from "@/components/portal-payments-routes"

export default function AdminPaymentPendingPage(props: {
  readonly params: Promise<{ paymentId: string }>
}) {
  return <PortalPaymentPendingPage portal="admin" params={props.params} />
}
