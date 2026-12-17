"use client"

import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  Calculator,
  CreditCard,
  FileEdit,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Globe,
  LayoutGrid,
  LifeBuoy,
  LogOut,
  MapPin,
  Menu,
  Package,
  Plug,
  PlusCircle,
  RotateCcw,
  Scale,
  Settings,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Truck,
  Users,
  X,
} from "lucide-react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { type ReactNode, useEffect, useRef, useState } from "react"

import { authClient } from "@/lib/auth-client"
import { webApiFetch } from "@/lib/client-api"

import { BrandLogo } from "./brand-logo"

export interface WorkspaceMembershipOption {
  readonly companyId: string
  readonly companyName: string
  readonly role: "customer_admin" | "customer_member"
}

export interface WorkspaceShellProps {
  readonly portal: "client" | "admin"
  readonly userName: string
  readonly userEmail: string
  readonly staffRole: "none" | "operations" | "finance" | "config_admin"
  readonly activeCompanyId: string | null
  readonly memberships: readonly WorkspaceMembershipOption[]
  readonly title: string
  readonly subtitle: string
  readonly children: ReactNode
}

export function WorkspaceShell({
  portal,
  userName,
  userEmail,
  staffRole,
  activeCompanyId,
  memberships,
  title,
  subtitle,
  children,
}: WorkspaceShellProps) {
  const pathname = usePathname()
  const router = useRouter()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [switchingCompany, setSwitchingCompany] = useState(false)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const openButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (drawerOpen) {
      closeButtonRef.current?.focus()
    }
  }, [drawerOpen])

  const base = portal === "admin" ? "/admin" : "/client"

  const navItems = [
    { href: `${base}/dashboard`, label: "Overview", icon: LayoutGrid },
    { href: `${base}/shipments`, label: "Shipments", icon: Package },
    { href: `${base}/quotes`, label: "Quotes", icon: FileText },
    { href: `${base}/pickups`, label: "Pickups", icon: Truck },
    { href: `${base}/booking-requests`, label: "Change requests", icon: FileEdit },
    { href: `${base}/documents`, label: "Documents", icon: FolderOpen },
    { href: `${base}/invoices`, label: "Invoices", icon: FileSpreadsheet },
    { href: `${base}/claims`, label: "Claims", icon: ShieldAlert },
    { href: `${base}/invoice-disputes`, label: "Disputes", icon: Scale },
    { href: `${base}/refunds`, label: "Refunds", icon: RotateCcw },
    { href: `${base}/support`, label: "Support", icon: LifeBuoy },
    { href: `${base}/addresses`, label: "Addresses", icon: MapPin },
    { href: `${base}/notifications`, label: "Notifications", icon: Bell },
    { href: `${base}/shipments/new`, label: "New request", icon: PlusCircle },
    ...(portal === "admin"
      ? [
          { href: "/admin/customers", label: "Customers", icon: Users },
          { href: "/admin/activity", label: "Activity & Inquiries", icon: Activity },
          ...(staffRole === "operations" || staffRole === "finance"
            ? [{ href: "/admin/reports", label: "Reports & exports", icon: BarChart3 }]
            : []),
          ...(staffRole === "operations" || staffRole === "config_admin"
            ? [{ href: "/admin/carriers", label: "Carriers", icon: Truck }]
            : []),
          ...(staffRole === "config_admin"
            ? [
                { href: "/admin/rate-rules", label: "Rate rules", icon: Calculator },
                { href: "/admin/service-areas", label: "Service areas", icon: Globe },
                {
                  href: "/admin/notification-templates",
                  label: "Templates",
                  icon: FileText,
                },
                { href: "/admin/integrations", label: "Integrations", icon: Plug },
              ]
            : []),
        ]
      : []),
    { href: `${base}/settings`, label: "Settings", icon: Settings },
    { href: `${base}/settings/company`, label: "Company", icon: Building2 },
    { href: `${base}/settings/team`, label: "Team", icon: Users },
    { href: `${base}/settings/security`, label: "Security & 2FA", icon: Shield },
    { href: `${base}/settings/preferences`, label: "Preferences", icon: SlidersHorizontal },
    { href: `${base}/settings/billing-settings`, label: "Billing Profile", icon: CreditCard },
  ]

  const currentCompanyName =
    memberships.find((m) => m.companyId === activeCompanyId)?.companyName ??
    (portal === "admin" ? "ShipSwift Operations" : "No company selected")

  async function handleCompanySwitch(nextCompanyId: string) {
    setSwitchingCompany(true)
    try {
      await webApiFetch("/me/active-company", {
        method: "POST",
        body: JSON.stringify({ companyId: nextCompanyId }),
      })
      router.refresh()
    } finally {
      setSwitchingCompany(false)
    }
  }

  async function handleSignOut() {
    await authClient.signOut()
    router.push("/login")
    router.refresh()
  }

  const initials =
    userName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "SS"

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-navy-deep px-4 py-6 text-white">
      <div>
        <div className="flex items-center justify-between px-2">
          <BrandLogo href="/" tone="light" size="sm" />
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close workspace navigation"
            onClick={() => {
              setDrawerOpen(false)
              openButtonRef.current?.focus()
            }}
            className="inline-flex size-9 items-center justify-center rounded-md text-slate-300 hover:bg-white/10 lg:hidden"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-6 rounded-lg border border-white/10 bg-navy p-3">
          <div className="text-[11px] font-bold tracking-wider text-slate-300 uppercase">
            {portal === "admin" ? `Staff · ${staffRole}` : "Business workspace"}
          </div>
          <div className="mt-1 truncate text-sm font-bold text-white">{currentCompanyName}</div>
          {memberships.length > 1 ? (
            <label className="mt-2.5 block">
              <span className="sr-only">Active company</span>
              <select
                aria-label="Switch active company"
                disabled={switchingCompany}
                value={activeCompanyId ?? memberships[0]?.companyId ?? ""}
                onChange={(event) => void handleCompanySwitch(event.target.value)}
                className="w-full rounded border border-white/20 bg-navy-deep px-2.5 py-1.5 text-xs text-white"
              >
                {memberships.map((m) => (
                  <option key={m.companyId} value={m.companyId}>
                    {m.companyName}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <nav aria-label="Workspace navigation" className="mt-6 flex flex-col gap-1">
          {navItems.map((item) => {
            const Icon = item.icon
            const isActive =
              item.href === `${base}/settings`
                ? pathname === item.href
                : pathname === item.href || pathname.startsWith(`${item.href}/`)
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                onClick={() => setDrawerOpen(false)}
                className={`flex min-h-10 items-center gap-3 rounded-md px-3 text-xs font-semibold transition-colors ${
                  isActive
                    ? "bg-orange text-navy-deep"
                    : "text-slate-200 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            )
          })}
        </nav>
      </div>

      <div className="space-y-2 border-t border-white/10 pt-4 text-xs text-slate-300">
        <Link
          href="/"
          className="flex min-h-9 items-center gap-2.5 rounded-md px-3 hover:bg-white/10 hover:text-white"
        >
          <Globe className="size-4" aria-hidden="true" />
          <span>Public website</span>
        </Link>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="flex min-h-9 w-full items-center gap-2.5 rounded-md px-3 text-left hover:bg-white/10 hover:text-white"
        >
          <LogOut className="size-4" aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen bg-surface text-ink lg:grid lg:grid-cols-[242px_1fr]">
      <aside aria-label="Workspace sidebar" className="hidden lg:block">
        {sidebarContent}
      </aside>

      {drawerOpen ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Workspace navigation"
        >
          <div className="w-[260px] shadow-2xl">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Dismiss navigation"
            className="flex-1 bg-navy-deep/60"
            onClick={() => {
              setDrawerOpen(false)
              openButtonRef.current?.focus()
            }}
          />
        </div>
      ) : null}

      <div className="flex min-h-screen flex-col">
        <header className="border-b border-border bg-white px-6 py-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                ref={openButtonRef}
                type="button"
                aria-label="Open workspace navigation"
                aria-expanded={drawerOpen}
                onClick={() => setDrawerOpen(true)}
                className="inline-flex size-10 items-center justify-center rounded-md border border-border text-navy lg:hidden"
              >
                <Menu className="size-5" aria-hidden="true" />
              </button>
              <div className="text-xs font-semibold text-muted-foreground">
                <span>{portal === "admin" ? "Operations" : "Workspace"}</span>
                <span className="mx-2">/</span>
                <strong className="text-ink">{title}</strong>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="hidden text-right sm:block">
                <div className="text-xs font-bold text-ink">{userName}</div>
                <div className="text-[11px] text-muted-foreground">{userEmail}</div>
              </div>
              <Link
                href={`${base}/settings/security`}
                className="inline-flex size-9 items-center justify-center rounded-full bg-navy text-xs font-bold text-white"
              >
                <span aria-hidden="true">{initials}</span>
                <span className="sr-only">{initials} — Security settings</span>
              </Link>
            </div>
          </div>
        </header>

        <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-navy">{title}</h1>
              <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>
            </div>
          </div>
          {children}
        </main>

        <footer className="border-t border-border bg-white px-6 py-4 text-xs text-muted-foreground">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4">
            <span>© 2026 ShipSwift</span>
            <div className="flex items-center gap-4">
              <Link href="/privacy" className="hover:underline">
                Privacy
              </Link>
              <Link href="/terms" className="hover:underline">
                Terms
              </Link>
              <Link href="/contact" className="hover:underline">
                Support
              </Link>
            </div>
          </div>
        </footer>
      </div>
    </div>
  )
}
