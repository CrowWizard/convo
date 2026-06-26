import { type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Skeleton } from "@/components/ui/misc";
import { AlertTriangle, Inbox, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdminApiError } from "@/lib/api";

/*
 * StateView — the unified loading / empty / error lifecycle surface required by
 * DESIGN.md: every business state must exist (loading, empty, error, disabled, selected).
 */

export function LoadingState({ label = "加载中...", className }: { label?: string; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 py-10 text-muted-foreground", className)}>
      <Loader2 className="animate-spin" size={20} />
      <span className="text-xs">{label}</span>
    </div>
  );
}

export function EmptyState({
  title = "暂无数据",
  hint,
  action,
  icon
}: {
  title?: string;
  hint?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
      <div className="text-muted-foreground/70">{icon ?? <Inbox size={22} />}</div>
      <p className="text-sm font-medium text-foreground">{title}</p>
      {hint ? <p className="text-xs text-muted-foreground max-w-sm">{hint}</p> : null}
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: AdminApiError; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
      <AlertTriangle size={20} className="text-destructive" />
      <p className="text-sm font-medium text-foreground">无法获取数据</p>
      <p className="text-xs text-muted-foreground max-w-sm">{error.message}</p>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-1">
          重新加载
        </Button>
      ) : null}
    </div>
  );
}

/* Table skeleton — for tabular loaders matching TableHead columns */
export function TableSkeleton({ rows = 5, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r} className="border-t border-border">
          {Array.from({ length: cols }).map((__, c) => (
            <td key={c} className="px-4 py-3">
              <Skeleton className="h-4 w-full" />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

/*
 * AsyncBoundary — switches loading/empty/error/content. Hands `data` to children
 * only when present; otherwise renders the matching state surface.
 */
export function AsyncBoundary<T>({
  loading,
  error,
  data,
  onRetry,
  isEmpty,
  empty,
  children
}: {
  loading: boolean;
  error: AdminApiError | undefined;
  data: T | undefined;
  onRetry?: () => void;
  isEmpty?: (value: T) => boolean;
  empty?: ReactNode;
  children: (value: T) => ReactNode;
}) {
  if (loading && data === undefined) return <LoadingState />;
  if (error && data === undefined) return <ErrorState error={error} onRetry={onRetry} />;
  if (data === undefined) return <LoadingState />;
  if (isEmpty?.(data)) return <>{empty ?? <EmptyState />}</>;
  return <>{children(data)}</>;
}