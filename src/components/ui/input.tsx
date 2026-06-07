import * as React from "react"

import { cn } from "@/lib/utils"

// Restyled per .design/DECISIONS.md — h-9 (36px) default, elevated surface
// (bg-card), focus ring tracks `--ring` (rust). Monospace is opt-in via
// `className="font-mono"` on consumers (PAT input, YAML editor, note-name
// format, license-key paste).

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-9 w-full rounded-md border border-input bg-card px-3 py-1.5 text-sm ring-offset-background transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-foreground-faint hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
