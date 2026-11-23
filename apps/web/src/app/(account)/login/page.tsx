import { ScaffoldNotice } from "@/components/scaffold-notice"

export default function LoginPlaceholderPage() {
  return (
    <ScaffoldNotice
      badge="R1 Auth Placeholder"
      title="Sign in to ShipSwift"
      description="Better Auth credentials, Google/Apple social login, and TOTP verification will be wired here in R1."
      actions={[{ href: "/", label: "Return Home", variant: "dark" }]}
    />
  )
}
