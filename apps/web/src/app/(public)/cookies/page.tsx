import { LegalPageView } from "@/components/public-sections"
import { LEGAL_PAGES } from "@/lib/public-content"

export default function CookiesPage() {
  return <LegalPageView page={LEGAL_PAGES.cookies!} />
}
