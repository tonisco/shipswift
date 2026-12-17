import { cn } from "cn"
import * as React from "react"

function Input({ className, type = "text", ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-navy transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-navy focus-visible:ring-3 focus-visible:ring-navy/15 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
        className,
      )}
      {...props}
    />
  )
}

export { Input }
