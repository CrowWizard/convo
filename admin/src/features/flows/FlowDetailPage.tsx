import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints, type FlowDetail, type FlowValidationResult } from "@/lib/endpoints";
import { PageHeader } from "@/components/page";
import { AsyncBoundary, EmptyState, ErrorState, LoadingState } from "@/components/state-view";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { AdminApiError } from "@/lib/api";
import { CodeEditor } from "@/components/code-editor";
import { ArrowLeft, CheckCircle2, GitBranch, History, PlayCircle, Rocket, RotateCcw } from "lucide-react";

export function FlowDetailPage() {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const id = params.id;

  // "new" renders an inline creator rather than a server-fetched detail.
  if (id === "new") return <CreateFlowView onCreated={(createdId) => navigate(`/flows/${createdId}`)} />;

  return <FlowEditorView id={id!} />;
}

function CreateFlowView({ onCreated }: { onCreated: (id: string) => void }) {
  const { activeTenantId } = useActiveTenant();
  const [name, setName] = useState("");
  const [yaml, setYaml] = useState(defaultFlowYaml(name || "new_flow"));
  const create = useMutation<FlowDetail>();

  return (
    <>
      <PageHeader title="新建 Flow" description="创建一份草稿，保存前会先做 YAML DSL 校验。" actions={
        <Link to="/flows" className={buttonClasses("outline", "sm")}><ArrowLeft size={14} /> 返回列表</Link>
      } />
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          <CardHeader>
            <CardTitle>Flow DSL</CardTitle>
            <CardDescription>YAML 编辑器（等宽字、行号、行内错误定位）</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground">Flow 名称</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="query_product"
                className="h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:ring-1 focus-visible:ring-ring"
              />
            </label>
            <CodeEditor value={yaml} onChange={setYaml} />
          </CardContent>
        </Card>
        <CreateSidePanel name={name} yaml={yaml} tenantId={activeTenantId} create={create} onCreated={onCreated} />
      </div>
    </>
  );
}

function CreateSidePanel({
  name, yaml, tenantId, create, onCreated
}: {
  name: string;
  yaml: string;
  tenantId?: string;
  create: ReturnType<typeof useMutation<FlowDetail>>;
  onCreated: (id: string) => void;
}) {
  const valid = name.trim().length > 0 && yaml.trim().length > 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>提示</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <p className="text-muted-foreground">草稿在保存后才会进入版本历史；首次保存后建议先校验再发布。</p>
        {create.error ? <p className="text-destructive text-xs">{create.error.message}</p> : null}
        <Button
          variant="primary"
          size="md"
          disabled={!valid || create.submitting}
          onClick={async () => {
            const res = await create.submit(() =>
              adminEndpoints.createFlow({ name: name.trim(), yaml }, tenantId)
            );
            if (res) onCreated(res.id);
          }}
        >
          <Rocket size={14} /> {create.submitting ? "创建中…" : "创建草稿"}
        </Button>
      </CardContent>
    </Card>
  );
}

function FlowEditorView({ id }: { id: string }) {
  const { data, loading, error, reload } = useAsync((signal) => adminEndpoints.getFlow(id, signal), [id]);
  const save = useMutation<FlowDetail>();
  const validate = useMutation<FlowValidationResult>();
  const publish = useMutation<FlowDetail>();
  const revert = useMutation<FlowDetail>();

  const [yaml, setYaml] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (data) {
      const source = data.draft ?? data.published;
      setYaml(source?.yaml ?? "");
      setDirty(false);
    }
  }, [data]);

  const errorLines = useMemo(() => {
    if (!validate.result || validate.result.ok) return [];
    return validate.result.errors
      .map((e) => e.line)
      .filter((v): v is number => typeof v === "number");
  }, [validate.result]);

  const canPublish = validate.result?.ok === true && !publish.submitting;
  const head = data?.published ? (
    <Badge variant="success"><CheckCircle2 size={12} className="mr-1" /> 已发布 v{data.published.version}</Badge>
  ) : (
    <Badge variant="outline">未发布</Badge>
  );

  return (
    <>
      <PageHeader
        title={data ? `Flow · ${data.name}` : "Flow"}
        description="编辑草稿、校验后发布，或回滚到历史版本。"
        actions={
          <>
            <Link to="/flows" className={buttonClasses("outline", "sm")}><ArrowLeft size={14} /> 返回</Link>
            {head}
          </>
        }
      />
      <AsyncBoundary loading={loading} error={error} data={data} onRetry={reload}>
        {(flow) => (
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <Card>
              <CardHeader>
                <CardTitle>DSL 编辑器</CardTitle>
                <CardDescription>
                  {dirty ? <Badge variant="draft">未保存</Badge> : <span className="text-xs text-muted-foreground">已同步草稿</span>}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <CodeEditor value={yaml} onChange={(v) => { setYaml(v); setDirty(true); }} errorLines={errorLines} />
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => validate.submit(() => adminEndpoints.validateFlow(flow.id, { yaml }))}
                    disabled={validate.submitting}>
                    <PlayCircle size={14} /> 校验
                  </Button>
                  <Button variant="primary" size="sm" disabled={!dirty || save.submitting}
                    onClick={async () => {
                      const res = await save.submit(() => adminEndpoints.saveFlow(flow.id, { yaml }));
                      if (res) setDirty(false);
                    }}>
                    <GitBranch size={14} /> 保存草稿
                  </Button>
                  <Button variant="primary" size="sm" disabled={!canPublish || publish.submitting}
                    onClick={async () => {
                      const res = await publish.submit(() => adminEndpoints.publishFlow(flow.id));
                      if (res) reload();
                    }}>
                    <Rocket size={14} /> 发布
                  </Button>
                </div>
                <ValidationPanel result={validate.result} error={validate.error} pending={validate.submitting} />
              </CardContent>
            </Card>

            <VersionHistoryCard
              flow={flow}
              onRevert={async (version) => {
                const res = await revert.submit(() => adminEndpoints.revertFlow(flow.id, { version }));
                if (res) reload();
              }}
              reverting={revert.submitting}
              revertError={revert.error}
            />
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}

function ValidationPanel({
  result, error, pending
}: { result: FlowValidationResult | undefined; error: AdminApiError | undefined; pending: boolean }) {
  if (pending) return <div className="mt-1"><LoadingState label="校验中…" /></div>;
  if (error) return <ErrorState error={error} />;
  if (!result) return <p className="text-xs text-muted-foreground">点击“校验”对 DSL 进行 dry-parse。</p>;
  return (
    <div className="mt-1 rounded-md border border-border bg-muted/30 p-3">
      {result.ok ? (
        <p className="flex items-center gap-2 text-sm text-success"><CheckCircle2 size={14} /> 校验通过，可以发布。</p>
      ) : (
        <div className="flex flex-col gap-1">
          <p className="text-sm text-destructive">校验未通过：</p>
          <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
            {result.errors.map((e, i) => (
              <li key={i}>
                {e.line !== undefined ? `L${e.line}: ` : ""}
                {e.message}{e.path ? ` (${e.path})` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function VersionHistoryCard({
  flow, onRevert, reverting, revertError
}: {
  flow: FlowDetail;
  onRevert: (version: number) => void;
  reverting: boolean;
  revertError: unknown;
}) {
  const published = flow.published;
  return (
    <Card>
      <CardHeader>
        <CardTitle><History size={14} className="mr-1 inline" /> 版本历史</CardTitle>
        <CardDescription>已发布版本与可回滚历史</CardDescription>
      </CardHeader>
      <CardContent>
        {revertError ? <p className="text-destructive text-xs pb-2">回滚失败</p> : null}
        {flow.history.length === 0 ? (
          <EmptyState title="无历史版本" hint="发布后这里会展示可回滚的版本。" />
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {flow.history.map((v) => {
              const isCurrent = published !== null && published.version === v.version;
              return (
                <li key={v.version} className="flex items-center justify-between gap-2 py-2.5">
                  <div className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-2 text-sm font-medium">
                      v{v.version}
                      <Badge variant={v.status === "published" ? "success" : "draft"}>{v.status}</Badge>
                      {isCurrent ? <Badge variant="secondary">当前</Badge> : null}
                    </span>
                    <span className="text-xs text-muted-foreground font-mono truncate max-w-[180px]">{v.checksum.slice(0, 10)}</span>
                  </div>
                  {isCurrent ? null : (
                    <Button variant="outline" size="sm" onClick={() => onRevert(v.version)} disabled={reverting}>
                      <RotateCcw size={13} /> 回滚
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function defaultFlowYaml(name: string): string {
  return [
    `name: ${name}`,
    `intent: ${name}`,
    `initial_state: greet`,
    ``,
    `states:`,
    `  greet:`,
    `    prompt: "请描述你的需求"`,
    `    next: done`,
    `  done:`,
    `    terminal: true`
  ].join("\n");
}
