import { type ReactNode } from "react";
import { cn } from "@/lib/cn";

/*
 * PageHeader — page-level title (display/headline scale per DESIGN.md §3)',
 * with optional descriptive metadata line and right-aligned actions.
 */
export function PageHeader({
  title,
  description,
  actions,
  className
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-2 md:flex-row md:items-end md:justify-between pb-4 border-b border-border", className)}>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold leading-tight tracking-tight">{title}</h1>
        {description ? <p className="text-sm text-muted-foreground max-w-prose">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2 shrink-0">{actions}</div> : null}
    </div>
  );
}

/* Field group — label + control + helper/error line for single-column config cards. */
export function FieldGroup({
  label,
  htmlFor,
  helper,
  error,
  children
}: {
  label: string;
  htmlFor?: string;
  helper?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">{label}</label>
      {children}
      {error
        ? <p className="text-xs text-destructive">{error}</p>
        : helper
        ? <p className="text-xs text-muted-foreground">{helper}</p>
        : null}
    </div>
  );
}