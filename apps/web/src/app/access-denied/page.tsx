import { ScaffoldNotice } from "@/components/scaffold-notice"

export default function AccessDeniedPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">
      <ScaffoldNotice
        badge="403 Access Denied"
        title="Permission required"
        description="Your current company role or session assurance level does not grant access to this resource."
        actions={[
          { href: "/login", label: "Sign In", variant: "primary" },
          { href: "/", label: "Return Home", variant: "dark" },
        ]}
      />
    </main>
  )
}
