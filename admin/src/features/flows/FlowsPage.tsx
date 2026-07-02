import { Link, useNavigate } from "react-router-dom";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints, type FlowDetail } from "@/lib/endpoints";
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
  const generate = useMutation<FlowDetail[]>();
  const { data, loading, error, reload } = useAsync(
    (signal) => adminEndpoints.listFlows(activeTenantId, signal).catch(() => []),
    [activeTenantId]
  );
  const existingNames = new Set((data ?? []).map((flow) => flow.name));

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
              disabled={generate.submitting || recommendedServiceFlows.every((flow) => existingNames.has(flow.name))}
              onClick={async () => {
                const created = await generate.submit(async () => {
                  const missing = recommendedServiceFlows.filter((flow) => !existingNames.has(flow.name));
                  const results: FlowDetail[] = [];
                  for (const flow of missing) {
                    results.push(await adminEndpoints.createFlow(flow, activeTenantId));
                  }
                  return results;
                });
                if (created) reload();
              }}
            >
              <Workflow size={14} /> {generate.submitting ? "生成中..." : "一键生成服务 Flow"}
            </Button>
            <Link to="/flows/new" className={buttonClasses("primary", "sm")}>
              <Plus size={14} /> 新建 Flow
            </Link>
          </>
        }
      />
      {generate.error ? <p className="mt-3 text-sm text-destructive">{generate.error.message}</p> : null}
      {generate.result ? (
        <p className="mt-3 text-sm text-muted-foreground">
          已生成 {generate.result.length} 个草稿；已存在的推荐 Flow 会自动跳过。请进入详情校验并发布。
        </p>
      ) : null}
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
                    <TableRow
                      key={f.id}
                      className="cursor-pointer"
                      onClick={() => navigate(`/flows/${encodeURIComponent(f.id)}`)}
                    >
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

const recommendedServiceFlows = [
  {
    name: "service_inquiry",
    yaml: `name: service_inquiry
intent: service_inquiry
initial_state: ask_service_need

states:
  ask_service_need:
    slot: service_need
    prompt: "您想咨询哪类服务？比如灭鼠、灭蟑螂、灭蚊蝇，或者直接说现场遇到的问题。"
    next: search_service

  search_service:
    tool:
      name: searchProducts
      input:
        query: "$slots.service_need"
        category: "病虫防治"
    next: answer_inquiry

  answer_inquiry:
    prompt: "我们先按您说的“$slots.service_need”帮您看服务范围、报价方式和注意事项。病虫防治服务通常需要结合地区、场所类型和面积确认。您如果需要预约，我可以继续帮您登记上门信息。"
    terminal: true`
  },
  {
    name: "service_request",
    yaml: `name: service_request
intent: service_request
initial_state: ask_service_need

states:
  ask_service_need:
    slot: service_need
    prompt: "请问需要处理哪类问题？比如鼠、蟑螂、蚊、蝇，或者多个一起处理。"
    next: ask_address

  ask_address:
    slot: service_address
    prompt: "请发一下服务地址或所在城市区域，我们先确认是否在服务范围内。"
    next: ask_place_type

  ask_place_type:
    slot: place_type
    prompt: "请问是住宅、餐饮店、办公室、仓库，还是其他场所？"
    next: ask_area

  ask_area:
    slot: area_size
    prompt: "大概面积是多少平方米？方便判断用量和报价。"
    next: ask_visit_time

  ask_visit_time:
    slot: expected_visit_time
    prompt: "您希望什么时候上门？可以发具体日期或时间段。"
    next: ask_contact

  ask_contact:
    slot: contact_info
    prompt: "麻烦留一个联系方式，方便师傅确认上门安排。"
    next: search_service

  search_service:
    tool:
      name: searchProducts
      input:
        query: "$slots.service_need"
        category: "病虫防治"
    next: done

  done:
    prompt: "好的，已记录您的上门需求：问题 $slots.service_need，地址 $slots.service_address，场所 $slots.place_type，面积 $slots.area_size，期望时间 $slots.expected_visit_time，联系方式 $slots.contact_info。我们会结合服务范围、面积和虫害情况确认是否可上门及具体费用。"
    terminal: true`
  }
];
