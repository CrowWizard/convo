import { useEffect, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { X } from "lucide-react";
import { Button } from "./button";

/*
 * Dialog — lightweight accessible modal (overlay + ESC + click-outside).
 * Per DESIGN.md §5 Dialogs: max-w-lg p-6 shadow-lg, centered.
 * For complex configuration use pages/sidebars rather than stacked modals.
 */

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  className
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={typeof title === "string" ? title : undefined}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        className="absolute inset-0 bg-foreground/40 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className={cn(
          "relative z-10 w-full max-w-lg rounded-xl border bg-card p-6 shadow-lg",
          className
        )}
      >
        <div className="flex items-start justify-between gap-4 pb-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold leading-tight">{title}</h2>
            {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
          </div>
          <Button variant="ghost" size="icon" aria-label="关闭" onClick={onClose}>
            <X size={16} />
          </Button>
        </div>
        <div className="py-4 text-sm">{children}</div>
        {footer ? <div className="flex items-center justify-end gap-2 pt-3">{footer}</div> : null}
      </div>
    </div>
  );
}