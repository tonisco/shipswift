import { PortalRefundsPage } from "@/components/portal-payments-routes"

export default function ClientRefundsPage(props: {
  readonly searchParams: Promise<{ invoiceId?: string; invoice?: string }>
}) {
  return <PortalRefundsPage portal="client" searchParams={props.searchParams} />
}
