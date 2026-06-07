import {
  CircleCheck,
  Info,
  LoaderCircle,
  OctagonX,
  TriangleAlert,
} from "lucide-react"
import { Toaster as Sonner } from "sonner"
import { useEffect, useState } from "react"

type ToasterProps = React.ComponentProps<typeof Sonner>

/**
 * G3 (UAT.md): Read the resolved theme from <html class="dark"> (set by
 * src/lib/theme/apply.ts). This replaces a now-removed dependency on a
 * separate theming library that previously had no provider mounted —
 * meaning Sonner was hard-locked to its 'system' default with no live
 * OS-toggle reaction. Reading the class on <html> makes Sonner track
 * our single source of truth.
 */
function useResolvedTheme(): 'light' | 'dark' {
  const read = (): 'light' | 'dark' =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  const [t, setT] = useState<'light' | 'dark'>(() => read())
  useEffect(() => {
    const obs = new MutationObserver(() => setT(read()))
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    })
    return () => obs.disconnect()
  }, [])
  return t
}

// Ink-pill toast surface used by all 4 named variants. Width left at the
// sonner default (~340px) — matches the .design/DECISIONS.md "340px wide"
// signature-toast lock.
const INK_PILL =
  "group-[.toaster]:bg-foreground-strong group-[.toaster]:text-background group-[.toaster]:border-foreground-strong [&_[data-description]]:text-background [&_[data-description]]:opacity-90"

const Toaster = ({ ...props }: ToasterProps) => {
  const theme = useResolvedTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: (
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-success-subtle text-success">
            <CircleCheck className="h-3.5 w-3.5" />
          </span>
        ),
        info: (
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-info-subtle text-muted-foreground">
            <Info className="h-3.5 w-3.5" />
          </span>
        ),
        warning: (
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-warn-subtle text-warn">
            <TriangleAlert className="h-3.5 w-3.5" />
          </span>
        ),
        error: (
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-danger-subtle text-danger">
            <OctagonX className="h-3.5 w-3.5" />
          </span>
        ),
        loading: <LoaderCircle className="h-4 w-4 animate-spin" />,
      }}
      toastOptions={{
        // Toast styling per .design/DECISIONS.md (signature moment = dark
        // pill, 340px, mono path) and .design/project/toasts.jsx (all named
        // variants on the dark pill, with a per-variant tinted icon ring).
        // The 260525-uir Alert-family tinted lock applied to sonner is
        // explicitly overridden here for the 4 named variants per
        // .planning/quick/260526-cb9-*/PLAN.md — Alert primitive itself
        // (src/components/ui/alert.tsx) still owns the tinted-bg + 3px
        // left-border treatment.
        duration: 4000,
        classNames: {
          toast:
            "group toast group-[.toaster]:rounded-lg group-[.toaster]:shadow-[var(--shadow-toast)] group-[.toaster]:border group-[.toaster]:bg-card group-[.toaster]:text-card-foreground group-[.toaster]:border-border",
          description: "group-[.toast]:text-muted-foreground",
          actionButton:
            "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton:
            "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
          success: `${INK_PILL} [&_[data-content]_div:last-child]:font-mono`,
          error: INK_PILL,
          warning: INK_PILL,
          info: INK_PILL,
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
