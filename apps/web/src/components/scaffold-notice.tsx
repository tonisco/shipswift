import Link from "next/link"

import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"

export interface ScaffoldAction {
  readonly href: string
  readonly label: string
  readonly variant?: "primary" | "dark"
}

export interface ScaffoldNoticeProps {
  readonly badge: string
  readonly title: string
  readonly description: string
  readonly actions?: readonly ScaffoldAction[]
}

export function ScaffoldNotice({ badge, title, description, actions = [] }: ScaffoldNoticeProps) {
  return (
    <Card className="p-2 shadow-xs">
      <CardHeader className="gap-3">
        <Badge
          variant="outline"
          className="border-primary/30 bg-primary/10 text-navy-deep uppercase tracking-wider font-bold"
        >
          {badge}
        </Badge>
        <CardTitle className="text-2xl sm:text-3xl font-bold tracking-tight text-navy-deep">
          <h1>{title}</h1>
        </CardTitle>
        <CardDescription className="max-w-[68ch] text-base leading-relaxed text-muted-foreground">
          {description}
        </CardDescription>
      </CardHeader>
      {actions.length > 0 ? (
        <CardContent className="flex flex-wrap gap-3 pt-2">
          {actions.map((action) => (
            <Link
              key={action.href}
              href={action.href}
              className={cn(
                buttonVariants({
                  variant: action.variant === "dark" ? "secondary" : "default",
                  size: "lg",
                }),
                "min-h-11 px-5 font-semibold",
              )}
            >
              {action.label}
            </Link>
          ))}
        </CardContent>
      ) : null}
    </Card>
  )
}
