import { Suspense } from "react"

import { LoginForm } from "@/components/auth-forms"
import { AuthShell } from "@/components/auth-shell"
import { getSocialProvidersAvailability } from "@/server/auth/config"

export default function LoginPage() {
  const socialProviders = getSocialProvidersAvailability()

  return (
    <AuthShell
      eyebrow="Account sign in"
      title="Welcome back."
      intro="Sign in to access your ShipSwift company workspace, team controls, and security settings."
      withPhoto
    >
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading sign-in...</p>}>
        <LoginForm socialProviders={socialProviders} />
      </Suspense>
    </AuthShell>
  )
}
