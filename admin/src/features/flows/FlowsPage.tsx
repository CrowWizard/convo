import { Link, useNavigate } from "react-router-dom";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints, type RecommendedServiceDraftResult } from "@/lib/endpoints";
import { PageHeader } from "@/components/page";
import { AsyncBoundary, EmptyState } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Table, TableContainer, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Card } from "@/components/ui/card";
import { Plus, Workflow } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";

export function FlowsPage() {
  const navigate = useNavigate();
  const { activeTenantId } = useActiveTenant();
  const generate = useMutation<RecommendedServiceDraftResult>();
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
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={generate.submitting}
              onClick={async () => {
                const result = await generate.submit(() => adminEndpoints.createRecommendedServiceDrafts(activeTenantId));
                if (result) reload();
              }}
            >
              <Workflow size={14} /> {generate.submitting ? "生成中..." : "生成租户服务 Flow"}
            </Button>
            <Link to="/flows/new" className={buttonClasses("primary", "sm")}>
              <Plus size={14} /> 新建 Flow
            </Link>
          </>
        }
      />
      {generate.error ? <p className="mt-3 text-sm text-destructive">{generate.error.message}</p> : null}
      {generate.result ? <GenerationResult result={generate.result} /> : null}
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
                  {rows.map((flow) => (
                    <TableRow
                      key={flow.id}
                      className="cursor-pointer"
                      onClick={() => navigate(`/flows/${encodeURIComponent(flow.id)}`)}
                    >
                      <TableCell>
                        <Link to={`/flows/${encodeURIComponent(flow.id)}`} className="text-sm font-medium hover:underline">
                          {flow.name}
                        </Link>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground font-mono">{flow.tenantId}</TableCell>
                      <TableCell>
                        {flow.currentPublishedVersion !== null
                          ? <Badge variant="success">v{flow.currentPublishedVersion}</Badge>
                          : <Badge variant="outline">未发布</Badge>}
                      </TableCell>
                      <TableCell>
                        {flow.hasDraft
                          ? <Badge variant="draft">草稿 v{flow.draftVersion}</Badge>
                          : <span className="text-xs text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{flow.updatedAt}</TableCell>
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

function GenerationResult({ result }: { result: RecommendedServiceDraftResult }) {
  const categories = result.source.categories.length > 0 ? result.source.categories.join("、") : "未配置分类";
  return (
    <div className="mt-3 space-y-1 text-sm text-muted-foreground" role="status">
      <p>已创建 {result.created.length} 个草稿，跳过 {result.skipped.length} 个已有 Flow。来源分类：{categories}。</p>
      {result.warnings.map((warning) => <p key={warning} className="text-amber-700">{warning}</p>)}
      <p>草稿不会自动发布，请进入详情校验后发布。</p>
    </div>
  );
}
