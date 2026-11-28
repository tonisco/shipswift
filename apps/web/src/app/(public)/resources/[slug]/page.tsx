import { notFound } from "next/navigation"

import { GuideArticleView } from "@/components/public-sections"
import { SHIPPING_GUIDES } from "@/lib/public-content"

export function generateStaticParams() {
  return SHIPPING_GUIDES.map((guide) => ({ slug: guide.slug }))
}

export default async function GuideDetailPage({
  params,
}: {
  readonly params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const guide = SHIPPING_GUIDES.find((item) => item.slug === slug)
  if (!guide) {
    notFound()
  }

  return <GuideArticleView guide={guide} />
}
