import type { NextConfig } from "next"

const R1_LEGACY_REDIRECTS = [
  ["/index.html", "/"],
  ["/app.html", "/app"],
  ["/about.html", "/about"],
  ["/services.html", "/services"],
  ["/ocean-freight.html", "/ocean-freight"],
  ["/air-freight.html", "/air-freight"],
  ["/road-freight.html", "/road-freight"],
  ["/shipment-visibility.html", "/shipment-visibility"],
  ["/business-shipping.html", "/business-shipping"],
  ["/platform.html", "/platform"],
  ["/resources.html", "/resources"],
  ["/guide-first-shipment.html", "/resources/first-shipment"],
  ["/guide-choose-freight.html", "/resources/choose-freight"],
  ["/guide-shipping-documents.html", "/resources/shipping-documents"],
  ["/contact.html", "/contact"],
  ["/privacy.html", "/privacy"],
  ["/terms.html", "/terms"],
  ["/cookies.html", "/cookies"],
  ["/login.html", "/login"],
  ["/signup.html", "/signup"],
  ["/forgot-password.html", "/forgot-password"],
  ["/reset-password.html", "/reset-password"],
  ["/verify-email.html", "/verify-email"],
  ["/onboarding.html", "/onboarding"],
  ["/accept-invitation.html", "/accept-invitation"],
  ["/two-factor-setup.html", "/two-factor-setup"],
  ["/two-factor-verify.html", "/two-factor-verify"],
  ["/recovery-codes.html", "/recovery-codes"],
  ["/recovery-code.html", "/recovery-code"],
  ["/access-denied.html", "/access-denied"],
  ["/session-expired.html", "/session-expired"],
  ["/client-settings.html", "/client/settings"],
  ["/client-company.html", "/client/settings/company"],
  ["/client-team.html", "/client/settings/team"],
  ["/client-security.html", "/client/settings/security"],
  ["/client-preferences.html", "/client/settings/preferences"],
  ["/client-billing-settings.html", "/client/settings/billing-settings"],
  ["/admin-settings.html", "/admin/settings"],
  ["/admin-company.html", "/admin/settings/company"],
  ["/admin-team.html", "/admin/settings/team"],
  ["/admin-security.html", "/admin/settings/security"],
  ["/admin-preferences.html", "/admin/settings/preferences"],
  ["/admin-billing-settings.html", "/admin/settings/billing-settings"],
  ["/admin-clients.html", "/admin/customers"],
  ["/admin-customer.html", "/admin/customers"],
  ["/admin-activity-log.html", "/admin/activity"],
] as const

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    unoptimized: true,
  },
  async redirects() {
    return R1_LEGACY_REDIRECTS.map(([source, destination]) => ({
      source,
      destination,
      permanent: false,
    }))
  },
}

export default nextConfig
