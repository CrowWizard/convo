import { Link } from "react-router-dom";
import { useAsync } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints } from "@/lib/endpoints";
import { PageHeader } from "@/components/page";
import { AsyncBoundary, EmptyState } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Table, TableContainer, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Card } from "@/components/ui/card";
import { Plus, Workflow } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";

export function FlowsPage() {
  const { activeTenantId } = useActiveTenant();
  const { data, loading, error, reload } = useAsync(
    (signal) => adminEndpoints.listFlows(activeTenantId, signal).catch(() => []),
    [activeTenantId]
  );

  return (
    <>
      <PageHeader
        title="Flows"
        description="工作流 DSL 列表。点击进入编辑、校验、发布与版本回滚。"
        actions={
          <Link to="/flows/new" className={buttonClasses("primary", "sm")}>
            <Plus size={14} /> 新建 Flow
          </Link>
        }
      />
      <AsyncBoundary loading={loading} error={error} data={data} onRetry={reload} isEmpty={(v) => v.length === 0}
        empty={<EmptyState title="暂无 Flow" hint="尚未登记任何 Flow 定义。点击右上角新建。" icon={<Workflow size={22} />} />}>
        {(rows) => (
          <div className="mt-5">
            <Card className="p-0">
              <TableContainer>
                <TableHeader>
                  <TableRow>
                    <TableHead>名称</TableHead>
                    <TableHead>租户</TableHead>
                    <TableHead>已发布版本</TableHead>
                    <TableHead>草稿</TableHead>
                    <TableHead>更新时间</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((f) => (
                    <TableRow key={f.id}>
                      <TableCell>
                        <Link to={`/flows/${encodeURIComponent(f.id)}`} className="text-sm font-medium hover:underline">
                          {f.name}
                        </Link>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground font-mono">{f.tenantId}</TableCell>
                      <TableCell>
                        {f.currentPublishedVersion !== null
                          ? <Badge variant="success">v{f.currentPublishedVersion}</Badge>
                          : <Badge variant="outline">未发布</Badge>}
                      </TableCell>
                      <TableCell>
                        {f.hasDraft
                          ? <Badge variant="draft">草稿 v{f.draftVersion}</Badge>
                          : <span className="text-xs text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{f.updatedAt}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </TableContainer>
            </Card>
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}
