import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/*
 * Tooltip — minimal hover/focus label for collapsed sidebar items and icon buttons.
 * Positioned to the right by default (rail use). Keeps accessible via keyboard focus.
 */
export function Tooltip({
  children,
  label,
  side = "right"
}: {
  children: ReactNode;
  label: string;
  side?: "right" | "top" | "bottom";
}) {
  const [open, setOpen] = useState(false);
  const position =
    side === "right"
      ? "left-full top-1/2 -translate-y-1/2 ml-2"
      : side === "top"
      ? "bottom-full left-1/2 -translate-x-1/2 mb-2"
      : "top-full left-1/2 -translate-x-1/2 mt-2";

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {open ? (
        <span
          role="tooltip"
          className={cn(
            "pointer-events-none absolute z-50 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md",
            position
          )}
        >
          {label}
        </span>
      ) : null}
    </span>
  );
}