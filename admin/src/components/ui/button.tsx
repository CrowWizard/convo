import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

/*
 * Button — shadcn-style variants aligned to DESIGN.md §5 Buttons.
 * Primary is Control Ink (rarity), outline is the workhorse secondary action.
 */

export type ButtonVariant = "primary" | "outline" | "ghost" | "link" | "destructive";
export type ButtonSize = "sm" | "md" | "icon";

const base =
  "inline-flex items-center justify-center gap-2 font-medium whitespace-nowrap rounded-md " +
  "transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring " +
  "disabled:pointer-events-none disabled:opacity-50 select-none";

const sizes: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs",
  md: "h-9 px-4 text-sm rounded-md", // 2.25rem height per DESIGN.md
  icon: "h-9 w-9 text-sm rounded-md"
};

const variants: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90",
  outline: "border border-input bg-background text-foreground shadow-sm hover:bg-accent hover:text-accent-foreground",
  ghost: "text-foreground hover:bg-accent hover:text-accent-foreground",
  link: "text-foreground underline-offset-4 hover:underline",
  destructive: "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90"
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

/* Reusable class string for anchoring Links / non-button elements to button styles. */
export function buttonClasses(variant: ButtonVariant = "outline", size: ButtonSize = "md"): string {
  return cn(base, sizes[size], variants[variant]);
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "outline", size = "md", type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(base, sizes[size], variants[variant], className)}
      {...props}
    />
  )
);
Button.displayName = "Button";