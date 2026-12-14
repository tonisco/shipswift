import { PortalRefundDetailPage } from "@/components/portal-payments-routes"

export default function AdminRefundDetailPage(props: {
  readonly params: Promise<{ refundId: string }>
}) {
  return <PortalRefundDetailPage portal="admin" params={props.params} />
}
