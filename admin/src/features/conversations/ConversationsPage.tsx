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
          <option value="policy">Policy 决策</option>
          <option value="state">状态更新</option>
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
                  <EventSummary event={e} />
                  <JsonView value={e.payload} />
                </li>
              ))}
          </ol>
        )
      )}
    </div>
  );
}

function EventSummary({ event }: { event: ConversationEvent }) {
  const payload = event.payload;
  const turnId = stringValue(payload.turnId);
  const decisionId = stringValue(payload.decisionId);
  const toolCallId = stringValue(payload.toolCallId);
  const summary = summarizeEvent(event);

  return (
    <div className="mb-2 rounded-md border border-border bg-muted/30 p-2 text-xs text-muted-foreground">
      <div className="text-foreground">{summary}</div>
      <div className="mt-1 flex flex-wrap gap-2 font-mono">
        {turnId ? <span>turn:{turnId.slice(0, 8)}</span> : null}
        {decisionId ? <span>decision:{decisionId.slice(0, 8)}</span> : null}
        {toolCallId ? <span>tool:{toolCallId.slice(0, 8)}</span> : null}
      </div>
    </div>
  );
}

function summarizeEvent(event: ConversationEvent): string {
  const payload = event.payload;

  if (event.kind === "policy_decided") {
    const stage = stringValue(payload.stage) ?? "unknown";
    const action = stringValue(payload.action) ?? "unknown";
    const skill = stringValue(payload.primarySkill);
    const requestedTools = stringArrayValue(payload.requestedTools);
    const suffix = requestedTools.length > 0 ? ` · requestedTools=${requestedTools.join(",")}` : "";
    return `Policy ${stage}: ${action}${skill ? ` · skill=${skill}` : ""}${suffix}`;
  }

  if (event.kind.startsWith("tool_")) {
    return `Tool ${event.kind.replace("tool_", "")}: ${stringValue(payload.toolName) ?? "unknown"}`;
  }

  if (event.kind === "state_transition") {
    return `Flow ${stringValue(payload.flowName) ?? "unknown"} -> ${stringValue(payload.stateName) ?? "unknown"}`;
  }

  if (event.kind === "state_updated") {
    const changes = Array.isArray(payload.changes) ? payload.changes.length : 0;
    return `State updated: ${changes} change${changes === 1 ? "" : "s"}`;
  }

  if (event.kind === "slot_updated") {
    const slots = isRecord(payload.slots) ? Object.keys(payload.slots) : [];
    return `Slots: ${slots.join(", ") || "none"}`;
  }

  return event.kind;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function stringArrayValue(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
