import type { ReactNode } from "react";

/** A value from KV or SQLite as short, readable text. */
export function Value({ value }: { value: unknown }) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return <code className="line-clamp-2 break-all font-mono text-xs">{text}</code>;
}

export const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString() : "—");

export const bytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 / 1024).toFixed(1)} MiB`;

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

/** "5m ago" style relative time. */
export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "just now";
  const units: [number, string][] = [[60, "m"], [60, "h"], [24, "d"], [30, "mo"], [12, "y"]];
  let value = seconds / 60;
  for (const [size, unit] of units) {
    if (value < size) return `${Math.floor(value)}${unit} ago`;
    value /= size;
  }
  return `${Math.floor(value)}y ago`;
}
