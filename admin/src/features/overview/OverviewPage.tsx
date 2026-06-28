import { useAsync } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints, type Overview, type HealthStatus } from "@/lib/endpoints";
import { useAuth } from "@/lib/auth";
import { PageHeader, FieldGroup } from "@/components/page";
import { AsyncBoundary, EmptyState } from "@/components/state-view";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";

export function OverviewPage() {
  const { account } = useAuth();
  const { activeTenantId } = useActiveTenant();
  const { data, loading, error, reload } = useAsync(
    (signal) => adminEndpoints.overview(activeTenantId, signal),
    [activeTenantId]
  );

  return (
    <>
      <PageHeader
        title="Overview"
        description={account?.role === "tenant_admin" ? "当前租户的 24h 会话、Flow 结果与最近事件。" : "引擎健康聚合与最近事件。Workspace 内所有配置改动以租户上下文为准。"}
        actions={
          <Button variant="outline" size="sm" onClick={reload}>
            <RefreshCw size={14} /> 刷新
          </Button>
        }
      />

      <AsyncBoundary loading={loading} error={error} data={data} onRetry={reload}>
        {(ov) => (
          <div className="mt-5 flex flex-col gap-5">
            {ov.health ? <HealthCard health={ov.health} /> : null}
            <MetricsCard metrics={ov.metrics} />
            <RecentEventsCard events={ov.recentEvents} />
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}

function HealthCard({ health }: { health: HealthStatus }) {
  const okCount = [health.fastify, health.redis, health.postgres].filter((s) => s === "ok").length;
  const overall: HealthStatus["status"] =
    health.status === "ok" ? "ok" : okCount < 3 ? "degraded" : "ok";
  return (
    <Card>
      <CardHeader>
        <CardTitle>系统健康</CardTitle>
        <CardDescription>聚合 fastify / redis / postgres 探活</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant={overall === "ok" ? "success" : overall === "degraded" ? "draft" : "destructive"}>
            {overall === "ok" ? "正常" : overall === "degraded" ? "降级" : "不可用"}
          </Badge>
          <StatusPill label="fastify" value={health.fastify} />
          <StatusPill label="redis" value={health.redis} />
          <StatusPill label="postgres" value={health.postgres} />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
          <FieldGroup label="fastify">{health.fastify}</FieldGroup>
          <FieldGroup label="redis">{health.redis}</FieldGroup>
          <FieldGroup label="postgres">{health.postgres}</FieldGroup>
        </div>
      </CardContent>
    </Card>
  );
}

function StatusPill({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        className={
          "h-2 w-2 rounded-full " +
          (value === "ok" ? "bg-success" : "bg-destructive")
        }
      />
      {label}
    </span>
  );
}

function MetricsCard({ metrics }: { metrics: Overview["metrics"] }) {
  const items = [
    { label: "24h 会话", value: metrics.conversations24h },
    { label: "完成 Flow", value: metrics.completedFlows24h },
    { label: "失败 Flow", value: metrics.failedFlows24h },
    { label: "平均延迟", value: `${metrics.avgLatencyMs} ms` }
  ];
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      {items.map((m) => (
        <Card key={m.label} className="shadow-sm">
          <CardContent className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{m.label}</span>
            <span className="text-xl font-semibold tabular-nums">{m.value}</span>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function RecentEventsCard({ events }: { events: Overview["recentEvents"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>最近事件</CardTitle>
        <CardDescription>运行态事件流，按租户上下文过滤</CardDescription>
      </CardHeader>
      <CardContent>
        {events.length === 0 ? (
          <EmptyState title="近无事件" hint="无近期运行态事件" />
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {events.map((e) => (
              <li key={e.id} className="flex items-start gap-3 py-2.5">
                <Badge variant="outline" className="mt-0.5 shrink-0">{e.kind}</Badge>
                <div className="flex flex-1 flex-col gap-0.5 min-w-0">
                  <span className="text-sm truncate">{e.summary}</span>
                  <span className="text-xs text-muted-foreground">{e.tenantId} · {e.createdAt}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
