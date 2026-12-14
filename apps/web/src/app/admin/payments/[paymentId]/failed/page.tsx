import { PortalPaymentFailedPage } from "@/components/portal-payments-routes"

export default function AdminPaymentFailedPage(props: {
  readonly params: Promise<{ paymentId: string }>
}) {
  return <PortalPaymentFailedPage portal="admin" params={props.params} />
}
