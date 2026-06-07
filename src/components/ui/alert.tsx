import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

// Restyled per .design/DECISIONS.md — tinted-bg + 3px left-border pattern
// across destructive / warn / success / info. Each variant pairs a
// `*-subtle` background with a `*-border` outline, an `*-ink` text color,
// and a saturated left border + icon color from the base token. The default
// (untinted) variant stays as a plain card.

const alertVariants = cva(
  "relative w-full rounded-md border border-l-[3px] p-4 [&>svg~*]:pl-7 [&>svg+div]:translate-y-[-3px] [&>svg]:absolute [&>svg]:left-4 [&>svg]:top-4",
  {
    variants: {
      variant: {
        default:
          "bg-card text-foreground border-l-border [&>svg]:text-foreground",
        destructive:
          "bg-danger-subtle text-danger-ink border-danger-border border-l-destructive [&>svg]:text-destructive",
        warn:
          "bg-warn-subtle text-warn-ink border-warn-border border-l-warn [&>svg]:text-warn",
        success:
          "bg-success-subtle text-success-ink border-success-border border-l-success [&>svg]:text-success",
        info:
          "bg-info-subtle text-info-ink border-info-border border-l-info [&>svg]:text-info",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

const Alert = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>
>(({ className, variant, ...props }, ref) => (
  <div
    ref={ref}
    role="alert"
    className={cn(alertVariants({ variant }), className)}
    {...props}
  />
))
Alert.displayName = "Alert"

const AlertTitle = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h5
    ref={ref}
    className={cn("mb-1 font-semibold leading-tight tracking-tight text-[12px]", className)}
    {...props}
  />
))
AlertTitle.displayName = "AlertTitle"

const AlertDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("text-[11px] leading-relaxed opacity-90 [&_p]:leading-relaxed", className)}
    {...props}
  />
))
AlertDescription.displayName = "AlertDescription"

export { Alert, AlertTitle, AlertDescription }
