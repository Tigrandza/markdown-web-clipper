import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

// Restyled per .design/DECISIONS.md (rust palette + canvas spec).
// Sizes: sm 32 / default 36 / lg 40. Icon variants square at each size.
// Variants: default (ink), outline, ghost, link, destructive, secondary, accent.
// Hover for outline/ghost = bg-muted (NOT bg-accent — would flash rust everywhere).

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium tracking-tight ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground border border-primary hover:bg-primary-hover hover:border-primary-hover",
        destructive:
          "bg-destructive text-destructive-foreground border border-destructive hover:bg-danger-ink hover:border-danger-ink",
        outline:
          "border border-input bg-card text-foreground hover:bg-muted hover:border-border-strong",
        secondary:
          "bg-secondary text-secondary-foreground border border-transparent hover:bg-muted",
        ghost:
          "border border-transparent text-foreground hover:bg-muted",
        link:
          "text-link underline-offset-4 hover:underline hover:text-link-hover border-none px-0",
        accent:
          "bg-accent text-accent-foreground border border-accent hover:bg-accent-hover hover:border-accent-hover",
      },
      size: {
        sm: "h-8 px-2.5 text-xs",
        default: "h-9 px-3 text-sm",
        lg: "h-10 px-4 text-sm",
        icon: "h-9 w-9 p-0",
        "icon-sm": "h-8 w-8 p-0",
        "icon-lg": "h-10 w-10 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
