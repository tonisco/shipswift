import "./globals.css"

import type { Metadata } from "next"
import localFont from "next/font/local"

import { cn } from "@/lib/utils"

const manrope = localFont({
  src: [
    {
      path: "../../public/assets/manrope-regular.ttf",
      weight: "400",
      style: "normal",
    },
    {
      path: "../../public/assets/manrope-bold.ttf",
      weight: "700",
      style: "normal",
    },
  ],
  variable: "--font-manrope",
  display: "swap",
})

export const metadata: Metadata = {
  title: "ShipSwift — Business Shipping Workspace",
  description:
    "Business freight quotes, booking confirmation, shipment visibility, and billing workspace.",
  icons: {
    icon: "/assets/favicon.svg",
  },
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={cn("font-sans", manrope.variable)}>
      <body className="min-h-screen">{children}</body>
    </html>
  )
}
