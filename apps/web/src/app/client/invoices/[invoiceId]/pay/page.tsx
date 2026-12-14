import { PortalInvoicePayPage } from "@/components/portal-payments-routes"

export default function ClientInvoicePayPage(props: {
  readonly params: Promise<{ invoiceId: string }>
}) {
  return <PortalInvoicePayPage portal="client" params={props.params} />
}
