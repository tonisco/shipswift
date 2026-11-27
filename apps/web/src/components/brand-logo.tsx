import Link from "next/link"

export function BrandLogo({
  href = "/",
  tone = "dark",
  size = "md",
}: {
  readonly href?: string
  readonly tone?: "dark" | "light"
  readonly size?: "sm" | "md"
}) {
  return (
    <Link
      href={href}
      className={`inline-flex items-center gap-2.5 font-extrabold tracking-tight ${
        size === "sm" ? "text-xl" : "text-2xl"
      } ${tone === "light" ? "text-white" : "text-navy"}`}
    >
      <svg
        viewBox="0 0 32 37"
        aria-hidden="true"
        className={`${size === "sm" ? "h-7 w-6" : "h-8 w-7"} ${tone === "light" ? "text-orange" : "text-orange-text"}`}
        fill="currentColor"
      >
        <path d="M2 8.5 16 1l14 7.5v16L16 36 2 24.5V8.5Zm4.5 2.4v10.9l9.5 6.4 9.5-6.4V10.9L16 5.8 6.5 10.9Z" />
        <path d="M16 11.2 22.8 15v7.5L16 26.2l-6.8-3.7V15L16 11.2Z" opacity="0.35" />
      </svg>
      <span>
        ShipSwift<span className={tone === "light" ? "text-orange" : "text-orange-text"}>.</span>
      </span>
    </Link>
  )
}
