import { ScaffoldNotice } from "@/components/scaffold-notice"

export default function SessionExpiredPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">
      <ScaffoldNotice
        badge="401 Session Expired"
        title="Please sign in again"
        description="Your ShipSwift session expired or was revoked. Re-authenticate to continue your workflow."
        actions={[
          { href: "/login", label: "Sign In Again", variant: "primary" },
          { href: "/", label: "Return Home", variant: "dark" },
        ]}
      />
    </main>
  )
}
