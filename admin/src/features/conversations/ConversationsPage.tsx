import { useState } from "react";
import { useAsync } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints, type ConversationSummary, type ConversationEvent } from "@/lib/endpoints";
import { PageHeader } from "@/components/page";
import { AsyncBoundary, EmptyState, ErrorState, LoadingState } from "@/components/state-view";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Table, TableContainer, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { JsonView } from "@/components/code-editor";

export function ConversationsPage() {
  const { activeTenantId } = useActiveTenant();
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const { data, loading, error, reload } = useAsync(
    (signal) => adminEndpoints.listConversations(activeTenantId, signal),
    [activeTenantId]
  );

  return (
    <>
      <PageHeader title="会话与事件回放" description="只读会话列表与事件流；按当前租户上下文过滤。" />
      <AsyncBoundary loading={loading} error={error} data={data} onRetry={reload} isEmpty={(v) => v.length === 0}
        empty={<EmptyState title="无会话" hint="当前租户上下文下没有会话记录" />}>
        {(rows) => (
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card className="p-0">
              <CardHeader className="px-4 pt-4">
                <CardTitle>会话列表</CardTitle>
                <CardDescription>{rows.length} 条</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <TableContainer className="border-t border-border">
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>用户</TableHead>
                      <TableHead>Flow</TableHead>
                      <TableHead>意图</TableHead>
                      <TableHead>状态</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((c) => (
                      <TableRow
                        key={c.id}
                        onClick={() => setSelectedId(c.id)}
                        className={selectedId === c.id ? "cursor-pointer bg-accent" : "cursor-pointer"}
                      >
                        <TableCell className="font-mono text-xs">{c.id.slice(0, 8)}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{c.userId}</TableCell>
                        <TableCell className="text-xs">{c.flowName ?? "—"}</TableCell>
                        <TableCell><Badge variant="outline">{c.intent ?? "—"}</Badge></TableCell>
                        <TableCell><Badge variant="secondary">{c.status}</Badge></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </TableContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>事件回放</CardTitle>
                <CardDescription>{selectedId ? `会话 ${selectedId.slice(0, 8)}` : "选择左侧会话以查看事件流"}</CardDescription>
              </CardHeader>
              <CardContent>
                {selectedId ? <EventStream conversationId={selectedId} /> : (
                  <EmptyState title="尚未选择会话" hint="从左侧列表选择一条会话以回放事件" />
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}

function EventStream({ conversationId }: { conversationId: string }) {
  const [filter, setFilter] = useState("all");
  const { data, loading, error, reload } = useAsync(
    (signal) => adminEndpoints.listConversationEvents(conversationId, signal),
    [conversationId]
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="w-44">
          <option value="all">全部事件</option>
          <option value="message">消息</option>
          <option value="intent">意图识别</option>
          <option value="flow">Flow 转移</option>
          <option value="tool">Tool 调用</option>
        </Select>
      </div>
      {loading ? <LoadingState /> : error ? <ErrorState error={error} onRetry={reload} /> : (
        data && data.length === 0 ? <EmptyState title="无事件" /> : (
          <ol className="flex flex-col gap-2">
            {data
              ?.filter((e) => filter === "all" || e.kind.includes(filter))
              .map((e) => (
                <li key={e.id} className="rounded-md border border-border bg-card p-3">
                  <div className="flex items-center justify-between gap-2 pb-2">
                    <Badge variant="outline">{e.kind}</Badge>
                    <span className="text-xs text-muted-foreground">{e.createdAt}</span>
                  </div>
                  <JsonView value={e.payload} />
                </li>
              ))}
          </ol>
        )
      )}
    </div>
  );
}
