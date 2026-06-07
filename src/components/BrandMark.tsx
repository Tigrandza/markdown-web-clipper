// src/components/BrandMark.tsx
//
// Brand mark for Clipper. Three variants:
//   - B-mark    (default ≥24px): bracket-free M+↓ that fills the squircle.
//     The brackets read as visual noise at toolbar scale (~37% of interior
//     width was spent on `[` `]` strokes that were whisker-thin at 32px)
//     so the toolbar/in-app default scales the M and arrow up to fill the
//     ~70-80% of the squircle interior they were previously crowded out of.
//   - B-small   (default ≤20px): hand-tuned pixel-aligned body for the
//     16px toolbar slot + favicon. Kept verbatim from the original handoff.
//   - B-bracket (opt-in only): original bracketed M↓ per .design/DECISIONS.md.
//     Retained behind explicit `variant="B-bracket"` for any future surface
//     that wants the [M↓] clip metaphor at large display sizes (≥40px where
//     the brackets aren't whisker-thin). No consumer currently forces it.
//
// Auto-switch by size: B-mark at ≥24px, B-small at ≤20px. Pass `variant`
// to force one (B-bracket is reachable only via this prop). Glyph fills
// track theme via var(--foreground-strong) and var(--background) so the
// mark inverts cleanly on dark backgrounds.
//
// Source: .design/project/marks.jsx (B-bracket + B-small variants);
// B-mark derived from B-bracket by dropping bracket paths and rescaling the
// M+↓ to the suggested envelope in quick-260526-efz PLAN <interfaces>.
//
// SYNC: If you change colors or geometry for ANY variant here, also update
// scripts/render-brand-mark.ts (SVG_B_BRACKET / SVG_B_SMALL / SVG_B_MARK
// constants — verbatim path-data, same fills) and run `pnpm render:icons`
// to refresh the toolbar PNGs at public/icon/{16,32,48,128}.png and the
// CWS listing icon at store-assets/icon/icon-128.png. The rasterizer
// hand-transcribes the SVG bodies below (CSS-var fills resolved to
// concrete hex from style.css).

import type { CSSProperties } from "react";

export type BrandMarkVariant = "B-bracket" | "B-small" | "B-mark";

export interface BrandMarkProps {
  /** Render size in CSS pixels. Auto-picks the variant unless overridden. */
  size?: number;
  /** Force a specific variant; otherwise: ≥24 → B-mark, ≤20 → B-small. */
  variant?: BrandMarkVariant;
  /**
   * Accessible label. Defaults to "Clipper". Pass `null` (or `aria-hidden`)
   * if the mark is decorative beside a visible wordmark.
   */
  title?: string | null;
  className?: string;
  style?: CSSProperties;
}

export function BrandMark({
  size = 24,
  variant,
  title = "Clipper",
  className,
  style,
}: BrandMarkProps) {
  const resolved: BrandMarkVariant = variant ?? (size <= 20 ? "B-small" : "B-mark");
  const ariaProps =
    title === null
      ? { "aria-hidden": true as const }
      : { role: "img" as const, "aria-label": title };

  if (resolved === "B-small") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        shapeRendering="crispEdges"
        className={className}
        style={style}
        {...ariaProps}
      >
        <rect width="16" height="16" rx={3.5} fill="var(--foreground-strong)" />
        {/* M — pixel-aligned, 1px-equiv strokes */}
        <path
          d="M 3 4 L 3 12 L 4.5 12 L 4.5 7 L 6 10 L 7 10 L 8.5 7 L 8.5 12 L 10 12 L 10 4 L 8.5 4 L 6.5 8 L 4.5 4 Z"
          fill="var(--background)"
        />
        {/* Down arrow — heavy, sits in the right gutter */}
        <path
          d="M 12 5 L 12 10.5 M 13.5 9 L 12 10.5 L 10.5 9"
          stroke="var(--background)"
          strokeWidth={1}
          strokeLinecap="square"
          fill="none"
        />
      </svg>
    );
  }

  if (resolved === "B-mark") {
    // B-mark (default ≥24px). Bracket-free; M and ↓ scaled up to occupy
    // ~75% of the squircle interior horizontally (x=12..54 of 64 viewBox).
    // M spans x=12..40 (width 28), y=18..46 (height 28) — derived from the
    // original B-bracket M (18..36.5 / 24..42) by uniform ~1.51× / 1.55×
    // scale + recenter. Arrow spans x=44..54, y=22..42 — preserves the
    // original ~2.3:1 M:arrow width ratio. Stroke bumped from 2.5 → 3 so
    // the arrow doesn't look thin against the heavier M.
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        className={className}
        style={style}
        {...ariaProps}
      >
        <rect width="64" height="64" rx={14} fill="var(--foreground-strong)" />
        {/* M */}
        <path
          d="M12 46 L12 18 L19 18 L26.5 33.5 L33 18 L40 18 L40 46 L34 46 L34 27.5 L28.5 40 L25.5 40 L18 27.5 L18 46 Z"
          fill="var(--background)"
        />
        {/* Down arrow */}
        <path
          d="M49 22 L49 42 M54 36 L49 42 L44 36"
          stroke="var(--background)"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
    );
  }

  // B-bracket (opt-in via variant="B-bracket"; not auto-picked).
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      style={style}
      {...ariaProps}
    >
      <rect width="64" height="64" rx={14} fill="var(--foreground-strong)" />
      {/* Left bracket */}
      <path
        d="M14 18 L10 18 L10 46 L14 46"
        stroke="var(--background)"
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {/* Right bracket */}
      <path
        d="M50 18 L54 18 L54 46 L50 46"
        stroke="var(--background)"
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {/* M */}
      <path
        d="M18 42 L18 24 L22.5 24 L27.5 34 L32 24 L36.5 24 L36.5 42 L32.5 42 L32.5 30 L29 38 L27 38 L22 30 L22 42 Z"
        fill="var(--background)"
      />
      {/* Down arrow */}
      <path
        d="M44 26 L44 38 M48 34 L44 38 L40 34"
        stroke="var(--background)"
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}
