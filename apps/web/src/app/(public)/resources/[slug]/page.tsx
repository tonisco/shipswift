import { notFound } from "next/navigation"

import { GuideArticleView } from "@/components/public-sections"
import { getGuideBySlug, SHIPPING_GUIDES } from "@/lib/public-content"

export function generateStaticParams() {
  return SHIPPING_GUIDES.flatMap((guide) => [{ slug: guide.slug }, { slug: `guide-${guide.slug}` }])
}

export default async function GuideDetailPage({
  params,
}: {
  readonly params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const guide = getGuideBySlug(slug)
  if (!guide) {
    notFound()
  }

  return <GuideArticleView guide={guide} />
}
