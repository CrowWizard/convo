import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

/*
 * Badge — semantic chips per DESIGN.md §5 Chips.
 * `draft` is the warm-sand exception for unpublished state.
 */
export type BadgeVariant = "default" | "secondary" | "outline" | "destructive" | "draft" | "success";

const variants: Record<BadgeVariant, string> = {
  default: "bg-primary text-primary-foreground border-transparent",
  secondary: "bg-secondary text-secondary-foreground border-transparent",
  outline: "text-foreground border-border bg-transparent",
  destructive: "bg-destructive text-destructive-foreground border-transparent",
  draft: "bg-draft text-draft-foreground border-transparent",
  success: "bg-success/15 text-success border-success/30"
};

export function Badge({
  variant = "default",
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { variant?: BadgeVariant }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold",
        variants[variant],
        className
      )}
      {...props}
    />
  );
}