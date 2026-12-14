import { PortalRefundDetailPage } from "@/components/portal-payments-routes"

export default function ClientRefundDetailPage(props: {
  readonly params: Promise<{ refundId: string }>
}) {
  return <PortalRefundDetailPage portal="client" params={props.params} />
}
