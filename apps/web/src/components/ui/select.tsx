import { cn } from "cn"
import * as React from "react"

function Select({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="select"
      className={cn(
        "flex w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-navy transition-colors outline-none focus-visible:border-navy focus-visible:ring-3 focus-visible:ring-navy/15 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  )
}

export { Select }
