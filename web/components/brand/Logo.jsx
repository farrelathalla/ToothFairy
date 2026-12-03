import { useId } from "react";

import { cn } from "@/lib/utils";
import { BRAND_BLUE, MARK_CENTER, MARK_VIEWBOX, TILE, TOOTH, TOOTH_VIEWBOX } from "./logoPaths";

/**
 * The ToothFairy mark: a white tooth on a blue rounded tile (same artwork as the app icons).
 *
 * Motion says what the app is doing rather than decorating it (all of it is dropped under
 * `prefers-reduced-motion`, see app/globals.css):
 *   - `intro`  — the mark comes into focus (sign-in).
 *   - `idle`   — a light gleam runs across the tile now and then, and on hover.
 *   - `scan`   — the gleam sweeps continuously while an analysis is running.
 * `tone="mono"` draws only the tooth in one colour (currentColor) for watermarks and dark tiles.
 */
export function LogoMark({ className, motion = "idle", tone = "brand", title = "ToothFairy" }) {
  const id = useId().replace(/:/g, "");
  const mono = tone === "mono";
  const a11y = {
    role: title ? "img" : undefined,
    "aria-label": title || undefined,
    "aria-hidden": title ? undefined : true,
  };
  const [cx, cy] = MARK_CENTER;

  if (mono) {
    return (
      <svg viewBox={TOOTH_VIEWBOX} {...a11y} className={cn("dl-mark shrink-0", `dl-mark--${motion}`, className)}>
        <path d={TOOTH} fill="currentColor" />
      </svg>
    );
  }

  return (
    <svg viewBox={MARK_VIEWBOX} {...a11y} className={cn("dl-mark shrink-0", `dl-mark--${motion}`, className)}>
      <defs>
        <clipPath id={`tile-${id}`}>
          <rect x={TILE.x} y={TILE.y} width={TILE.size} height={TILE.size} rx={TILE.r} />
        </clipPath>
        <linearGradient id={`gleam-${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0.35" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>

      <g className="dl-mark-body" style={{ transformOrigin: `${cx}px ${cy}px` }}>
        <rect x={TILE.x} y={TILE.y} width={TILE.size} height={TILE.size} rx={TILE.r} fill={BRAND_BLUE} />
        <path d={TOOTH} fill="#fff" />
        {/* A soft band of light travelling across the tile. */}
        <g clipPath={`url(#tile-${id})`}>
          <rect
            className="dl-mark-gleam"
            x="-160"
            y="0"
            width="120"
            height="560"
            fill={`url(#gleam-${id})`}
            transform="skewX(-20)"
          />
        </g>
      </g>
    </svg>
  );
}

/** "ToothFairy" set as the wordmark. */
export function Wordmark({ className, tone = "brand", title = "ToothFairy" }) {
  const mono = tone === "mono";
  return (
    <span
      aria-label={title}
      className={cn(
        "dl-word shrink-0 text-[17px] font-bold leading-none tracking-tight",
        mono ? "text-current" : "text-[hsl(var(--brand-navy))]",
        className
      )}
    >
      ToothFairy
    </span>
  );
}

/** Mark + wordmark, for page headers. */
export function Logo({ className, markClassName, motion = "idle" }) {
  return (
    <span className={cn("dl-logo group inline-flex items-center gap-2.5", className)}>
      <LogoMark motion={motion} className={cn("h-8 w-auto", markClassName)} title="" />
      <span className="flex flex-col gap-[3px] leading-none">
        <Wordmark />
        <span className="text-[9.5px] font-medium tracking-wide text-muted-foreground">
          <span className="font-semibold text-[hsl(var(--brand-navy))]">XAI</span> · by NAIA
        </span>
      </span>
    </span>
  );
}

/**
 * The mark as a faint silhouette behind content (dr Gilang: copies and screenshots of the
 * white pages should carry the brand). Purely decorative, never intercepts a tap.
 */
export function LogoWatermark({ className }) {
  return (
    <LogoMark
      tone="mono"
      motion="static"
      title=""
      className={cn("pointer-events-none select-none text-[hsl(var(--brand-navy))]", className)}
    />
  );
}
