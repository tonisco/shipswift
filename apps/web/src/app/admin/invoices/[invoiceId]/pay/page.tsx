import { PortalInvoicePayPage } from "@/components/portal-payments-routes"

export default function AdminInvoicePayPage(props: {
  readonly params: Promise<{ invoiceId: string }>
}) {
  return <PortalInvoicePayPage portal="admin" params={props.params} />
}
