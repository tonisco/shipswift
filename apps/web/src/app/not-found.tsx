import { ScaffoldNotice } from "@/components/scaffold-notice"

export default function NotFoundPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">
      <ScaffoldNotice
        badge="404 Not Found"
        title="Page not found"
        description="The requested ShipSwift page does not exist or has moved."
        actions={[{ href: "/", label: "Return to ShipSwift", variant: "primary" }]}
      />
    </main>
  )
}
