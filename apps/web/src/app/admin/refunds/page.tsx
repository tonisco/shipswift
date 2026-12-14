import { PortalRefundsPage } from "@/components/portal-payments-routes"

export default function AdminRefundsPage(props: {
  readonly searchParams: Promise<{ invoiceId?: string; invoice?: string }>
}) {
  return <PortalRefundsPage portal="admin" searchParams={props.searchParams} />
}
