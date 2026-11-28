"use client"

import { ArrowRight, Search } from "lucide-react"
import Link from "next/link"
import { useState } from "react"

import type { GuideArticle } from "@/lib/public-content"

const CATEGORIES = [
  "All guides",
  "Getting started",
  "Shipping essentials",
  "Planning ahead",
] as const

export function ResourcesLibrary({ guides }: { readonly guides: readonly GuideArticle[] }) {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("All guides")
  const [query, setQuery] = useState("")

  const normalizedQuery = query.trim().toLowerCase()
  const filtered = guides.filter((guide) => {
    const matchesCategory = category === "All guides" || guide.category === category
    const matchesSearch =
      !normalizedQuery ||
      guide.title.toLowerCase().includes(normalizedQuery) ||
      guide.description.toLowerCase().includes(normalizedQuery)
    return matchesCategory && matchesSearch
  })

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-y border-border py-5">
        <div role="group" aria-label="Guide categories" className="flex flex-wrap gap-2">
          {CATEGORIES.map((item) => {
            const active = category === item
            return (
              <button
                key={item}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(item)}
                className={`min-h-10 rounded-md px-4 py-2 text-xs font-bold transition-colors ${
                  active
                    ? "bg-navy text-white"
                    : "text-ink hover:bg-surface border border-border bg-white"
                }`}
              >
                {item}
              </button>
            )
          })}
        </div>

        <label className="relative flex items-center">
          <span className="sr-only">Search shipping guides</span>
          <Search
            className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Try “documents”"
            className="text-ink min-h-10 w-64 rounded-md border border-border bg-white pr-3 pl-9 text-sm"
          />
        </label>
      </div>

      {filtered.length === 0 ? (
        <p className="bg-surface rounded-lg border border-border p-6 text-sm text-muted-foreground">
          No guides match that search. Try another keyword or select All guides.
        </p>
      ) : (
        <div className="grid gap-6 md:grid-cols-3">
          {filtered.map((guide) => (
            <Link
              key={guide.slug}
              href={`/resources/${guide.slug}`}
              className="group flex flex-col overflow-hidden rounded-xl border border-border bg-white transition-shadow hover:shadow-md"
            >
              <img src={guide.image} alt={guide.alt} className="h-44 w-full object-cover" />
              <div className="flex flex-1 flex-col p-6">
                <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                  <span className="text-orange-text">{guide.category}</span>
                  <span>{guide.time}</span>
                </div>
                <h2 className="mt-2 text-lg font-bold text-navy">{guide.title}</h2>
                <p className="mt-2 text-sm text-muted-foreground">{guide.description}</p>
                <span className="mt-auto inline-flex items-center gap-2 pt-5 text-xs font-bold text-navy group-hover:text-orange-text">
                  <span>Read the guide</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
