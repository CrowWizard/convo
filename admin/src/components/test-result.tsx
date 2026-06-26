import { type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { CheckCircle2, XCircle, Clock } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { JsonView } from "./code-editor";

/*
 * TestResultCard — unified dry-run panel for Adapter / Provider / Tool / Tenant tests,
 * per DESIGN.md §5 Form: success uses success accent, failure uses destructive.
 * Results render read-only Card + structured payload.
 */
export function TestResultCard({
  pending,
  ok,
  latencyMs,
  error,
  data,
  title = "试运行结果",
  extra
}: {
  pending?: boolean;
  ok?: boolean;
  latencyMs?: number;
  error?: string;
  data?: unknown;
  title?: string;
  extra?: ReactNode;
}) {
  return (
    <Card className="bg-card">
      <CardContent>
        <div className="flex items-center justify-between gap-3 pb-3">
          <div className="flex items-center gap-2">
            {pending ? (
              <Clock size={16} className="text-muted-foreground animate-pulse" />
            ) : ok === true ? (
              <CheckCircle2 size={16} className="text-success" />
            ) : ok === false ? (
              <XCircle size={16} className="text-destructive" />
            ) : (
              <Clock size={16} className="text-muted-foreground" />
            )}
            <span className="text-sm font-semibold">{title}</span>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {latencyMs !== undefined ? <span>{latencyMs} ms</span> : null}
            {extra}
          </div>
        </div>

        {pending ? (
          <p className="text-xs text-muted-foreground py-3">运行中…</p>
        ) : ok === false && error ? (
          <p className={cn("text-xs text-destructive py-1")}>{error}</p>
        ) : data !== undefined ? (
          <JsonView value={data} />
        ) : (
          <p className="text-xs text-muted-foreground py-3">尚未执行试运行</p>
        )}
      </CardContent>
    </Card>
  );
}