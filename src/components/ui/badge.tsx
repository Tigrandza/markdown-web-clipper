import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

// Restyled per .design/DECISIONS.md.
//
// Added variants from the canvas's component sheet:
//   - `pro`       — rust fill + white text. Pro chip / promo badge.
//   - `builtin`   — monospace neutral chip for "built-in" template suffix.
//   - `extractor` — same shape as builtin, used for "defuddle" / "defuddle + selectors".
//   - `success` / `warn` / `info` — tinted-bg + ink-text status chips matching the alert family.
//
// `default` (ink fill) and `secondary` / `destructive` / `outline` retained for
// back-compat with existing call sites. Per-surface adoption (e.g. swapping
// ProSection's `<Badge>Pro</Badge>` to `variant="pro"`) is a later pass.

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold leading-none whitespace-nowrap transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground hover:bg-primary-hover",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-muted",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground",
        outline: "text-foreground border-border",
        pro:
          "border-transparent bg-pro-bg text-pro-fg",
        builtin:
          "bg-info-subtle text-muted-foreground border-info-border font-mono font-medium tracking-normal text-[10px] px-1.5",
        extractor:
          "bg-info-subtle text-muted-foreground border-info-border font-mono font-medium tracking-normal text-[10px] px-1.5",
        success:
          "bg-success-subtle text-success-ink border-success-border",
        warn:
          "bg-warn-subtle text-warn-ink border-warn-border",
        info:
          "bg-info-subtle text-info-ink border-info-border",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  )
}

export { Badge, badgeVariants }
