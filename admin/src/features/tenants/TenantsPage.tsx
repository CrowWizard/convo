import { Link, useNavigate } from "react-router-dom";
import { useAsync } from "@/lib/use-async";
import { adminEndpoints } from "@/lib/endpoints";
import { PageHeader } from "@/components/page";
import { AsyncBoundary, EmptyState } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableContainer, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Building2 } from "lucide-react";

export function TenantsPage() {
  const navigate = useNavigate();
  const { data, loading, error, reload } = useAsync(() => adminEndpoints.listTenants().catch(() => []));

  return (
    <>
      <PageHeader title="租户列表" description="每个租户的 Flow 覆盖、Adapter 绑定、Provider 绑定与环境变量。" actions={
        <Link to="/tenants/new" className={buttonClasses("primary", "sm")}>新建租户</Link>
      } />
      <AsyncBoundary loading={loading} error={error} data={data} onRetry={reload} isEmpty={(v) => v.length === 0}
        empty={<EmptyState title="暂无租户" hint="还没有任何租户。" icon={<Building2 size={22} />} />}>
        {(rows) => (
          <div className="mt-5">
            <Card className="p-0">
              <TableContainer>
                <TableHeader>
                  <TableRow>
                    <TableHead>名称</TableHead>
                    <TableHead>唯一用户名</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>绑定 Flow</TableHead>
                    <TableHead>创建时间</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((t) => (
                    <TableRow
                      key={t.id}
                      className="cursor-pointer"
                      onClick={() => navigate(`/tenants/${encodeURIComponent(t.id)}`)}
                    >
                      <TableCell>
                        <Link to={`/tenants/${encodeURIComponent(t.id)}`} className="text-sm font-medium hover:underline">{t.name}</Link>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">{t.slug}</TableCell>
                      <TableCell><Badge variant={t.status === "active" ? "success" : t.status === "paused" ? "draft" : "destructive"}>{t.status}</Badge></TableCell>
                      <TableCell className="text-sm tabular-nums">{t.flowsBound}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{t.createdAt}</TableCell>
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
