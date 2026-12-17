import { cn } from "cn"
import * as React from "react"

function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    // eslint-disable-next-line jsx-a11y/label-has-associated-control -- Reusable primitive; callers supply htmlFor or nest a control.
    <label
      data-slot="label"
      className={cn("block text-xs font-semibold tracking-wide text-navy select-none", className)}
      {...props}
    />
  )
}

export { Label }
