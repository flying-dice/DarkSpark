import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * DarkSpark's mark: a cloud cut like armour plate (Cloudflare meets
 * Transformers) with a four-point spark at its core and two speed stripes.
 * Keep in sync with `../logo.svg`, which is the favicon.
 */
export function LogoMark({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  const ref = (name: string) => `url(#${id}-${name})`;
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label="DarkSpark" className={cn("size-8 shrink-0", className)}>
      <defs>
        <linearGradient id={`${id}-body`} x1="8" y1="12" x2="56" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#4b3592" />
          <stop offset="0.55" stopColor="#1c1445" />
          <stop offset="1" stopColor="#0a0820" />
        </linearGradient>
        <linearGradient id={`${id}-edge`} x1="6" y1="14" x2="60" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ff9a3c" />
          <stop offset="1" stopColor="#e11d8f" />
        </linearGradient>
        <radialGradient id={`${id}-glow`} cx="33" cy="31" r="17" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffb347" stopOpacity="0.75" />
          <stop offset="0.6" stopColor="#e11d8f" stopOpacity="0.25" />
          <stop offset="1" stopColor="#e11d8f" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-spark`} x1="33" y1="18" x2="33" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.5" stopColor="#ffe3a3" />
          <stop offset="1" stopColor="#ff9a3c" />
        </linearGradient>
      </defs>
      <path
        d="M10 46 5 41v-6l5-5 7-1 3-7 6-6 8-3 8 2 5 5 2 6 6 1 5 5v8l-5 6Z"
        fill={ref("body")}
        stroke={ref("edge")}
        strokeWidth="2"
        strokeLinejoin="miter"
      />
      <path d="m17 29 3-7 6-6 8-3-4 11-8 5Z" fill="#fff" fillOpacity=".09" />
      <path d="m34 13 8 2 5 5-7 2Z" fill="#fff" fillOpacity=".06" />
      <path d="m10 46-5-5v-6l5-5 7-1-3 8Z" fill="#000" fillOpacity=".22" />
      <circle cx="33" cy="31" r="17" fill={ref("glow")} />
      <path d="m33 17 2.8 11.2L47 31l-11.2 2.8L33 45l-2.8-11.2L19 31l11.2-2.8Z" fill={ref("spark")} />
      <path d="M38 50.5h20l-2 3H36Z" fill="#ff9a3c" />
      <path d="M44 56h14l-1.6 3H42.4Z" fill="#e11d8f" />
    </svg>
  );
}

/** Mark plus wordmark. */
export function Logo({ className, markClassName }: { className?: string; markClassName?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark className={markClassName} />
      <span className="text-lg font-black tracking-tight">
        Dark
        <span className="bg-gradient-to-r from-orange-400 to-fuchsia-500 bg-clip-text text-transparent">Spark</span>
      </span>
    </span>
  );
}
