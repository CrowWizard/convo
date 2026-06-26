import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAsync, useMutation } from "@/lib/use-async";
import { adminEndpoints, type TenantDetail } from "@/lib/endpoints";
import { PageHeader, FieldGroup } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { JsonView } from "@/components/code-editor";
import { TestResultCard } from "@/components/test-result";
import { ArrowLeft, Save, PlayCircle, Trash2, Plus } from "lucide-react";
import type { TenantTestResult } from "@/lib/contracts";

export function TenantDetailPage() {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  if (params.id === "new") return <CreateTenantView onCreated={(id) => navigate(`/tenants/${id}`)} />;
  return <TenantEditView id={params.id!} />;
}

function CreateTenantView({ onCreated }: { onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const create = useMutation<TenantDetail>();

  return (
    <>
      <PageHeader title="新建租户" actions={<Link to="/tenants" className={buttonClasses("outline", "sm")}><ArrowLeft size={14} /> 返回</Link>} />
      <Card className="mt-5 max-w-xl">
        <CardHeader><CardTitle>基础信息</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <FieldGroup label="名称"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="客户 A" /></FieldGroup>
          <FieldGroup label="Slug"><Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="customer-a" /></FieldGroup>
          {create.error ? <p className="text-destructive text-xs">{create.error.message}</p> : null}
          <Button variant="primary" size="sm" disabled={!name || !slug || create.submitting}
            onClick={async () => {
              const res = await create.submit(() => adminEndpoints.putTenant(slug, {
                name, slug, status: "active", envJson: {}, flowOverrides: [], adapterBinding: null, llmProviderId: null, knowledgeProviderId: null
              }));
              if (res) onCreated(res.id);
            }}>
            <Save size={14} /> {create.submitting ? "创建中…" : "创建租户"}
          </Button>
        </CardContent>
      </Card>
    </>
  );
}

function TenantEditView({ id }: { id: string }) {
  const { data, loading, error, reload } = useAsync(() => adminEndpoints.getTenant(id));
  const save = useMutation<TenantDetail>();
  const test = useMutation<TenantTestResult>();
  const [detail, setDetail] = useState<TenantDetail | undefined>(undefined);

  useEffect(() => { if (data) setDetail(data); }, [data]);

  return (
    <>
      <PageHeader title={detail ? detail.name : "租户"} description="Flow 覆盖 / Adapter 与 Provider 绑定 / 环境变量"
        actions={
          <>
            <Link to="/tenants" className={buttonClasses("outline", "sm")}><ArrowLeft size={14} /> 返回</Link>
            {detail ? <Badge variant={detail.status === "active" ? "success" : detail.status === "paused" ? "draft" : "destructive"}>{detail.status}</Badge> : null}
          </>
        } />
      <AsyncBoundary loading={loading} error={error} data={detail} onRetry={reload}>
        {(t) => (
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card>
              <CardHeader><CardTitle>基础信息</CardTitle><CardDescription>名称 / Slug / 状态</CardDescription></CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <FieldGroup label="名称"><Input value={t.name} onChange={(e) => setDetail({ ...t, name: e.target.value })} /></FieldGroup>
                  <FieldGroup label="Slug"><Input value={t.slug} onChange={(e) => setDetail({ ...t, slug: e.target.value })} /></FieldGroup>
                  <FieldGroup label="状态">
                    <Select value={t.status} onChange={(e) => setDetail({ ...t, status: e.target.value as TenantDetail["status"] })}>
                      <option value="active">active</option>
                      <option value="paused">paused</option>
                      <option value="disabled">disabled</option>
                    </Select>
                  </FieldGroup>
                  <FieldGroup label="Adapter 绑定">
                    <Select value={t.adapterBinding ?? ""} onChange={(e) => setDetail({ ...t, adapterBinding: (e.target.value || null) as TenantDetail["adapterBinding"] })}>
                      <option value="">未绑定</option>
                      <option value="rule">rule</option>
                      <option value="intento">intento</option>
                    </Select>
                  </FieldGroup>
                  <FieldGroup label="LLM Provider"><Input value={t.llmProviderId ?? ""} onChange={(e) => setDetail({ ...t, llmProviderId: e.target.value || null })} placeholder="未绑定" /></FieldGroup>
                  <FieldGroup label="Knowledge Provider"><Input value={t.knowledgeProviderId ?? ""} onChange={(e) => setDetail({ ...t, knowledgeProviderId: e.target.value || null })} placeholder="未绑定" /></FieldGroup>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Flow 覆盖</CardTitle>
                <CardDescription>每租户可覆盖默认已发布 Flow 版本</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <ul className="flex flex-col gap-2">
                  {t.flowOverrides.map((ov, idx) => (
                    <li key={idx} className="grid grid-cols-[minmax(0,1fr)_100px_40px] gap-2">
                      <Input value={ov.flowName} onChange={(e) => setDetail({ ...t, flowOverrides: t.flowOverrides.map((o, i) => i === idx ? { ...o, flowName: e.target.value } : o) })} placeholder="flow_name" />
                      <Input type="number" value={ov.version} onChange={(e) => setDetail({ ...t, flowOverrides: t.flowOverrides.map((o, i) => i === idx ? { ...o, version: Number(e.target.value) } : o) })} />
                      <Button variant="ghost" size="icon" aria-label="删除覆盖" onClick={() => setDetail({ ...t, flowOverrides: t.flowOverrides.filter((_, i) => i !== idx) })}>
                        <Trash2 size={16} className="text-muted-foreground" />
                      </Button>
                    </li>
                  ))}
                </ul>
                <Button variant="outline" size="sm" onClick={() => setDetail({ ...t, flowOverrides: [...t.flowOverrides, { flowName: "", version: 1 }] })}>
                  <Plus size={14} /> 新增覆盖
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle>环境变量</CardTitle><CardDescription>租户级 env（明文，敏感项请用外部 secret store）</CardDescription></CardHeader>
              <CardContent>
                <Textarea rows={6} className="resize-y font-mono text-xs"
                  value={JSON.stringify(t.envJson, null, 2)}
                  onChange={(e) => { try { setDetail({ ...t, envJson: JSON.parse(e.target.value) }); } catch { /* keep */ } }}
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>端到端试运行</CardTitle>
                <CardDescription>recognize → slot → flow → tool（强制 dry-run）</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <Button variant="primary" size="sm" disabled={test.submitting}
                  onClick={() => test.submit(() => adminEndpoints.testTenant(t.id))}>
                  <PlayCircle size={14} /> {test.submitting ? "运行中…" : "试运行管线"}
                </Button>
                {test.result ? (
                  <div className="flex flex-col gap-2">
                    <Badge variant={test.result.ok ? "success" : "destructive"}>{test.result.ok ? "成功" : "失败"}</Badge>
                    <JsonView value={{ ok: test.result.ok, error: test.result.error, steps: test.result.steps }} />
                  </div>
                ) : null}
                {test.error ? <p className="text-destructive text-xs">{test.error.message}</p> : null}
              </CardContent>
            </Card>

            <div className="flex items-center gap-2">
              <Button variant="primary" size="md" disabled={!detail || save.submitting}
                onClick={() => { if (detail) void save.submit(() => adminEndpoints.putTenant(t.id, { name: t.name, slug: t.slug, status: t.status, envJson: t.envJson, flowOverrides: t.flowOverrides, adapterBinding: t.adapterBinding, llmProviderId: t.llmProviderId, knowledgeProviderId: t.knowledgeProviderId })); }}>
                <Save size={14} /> {save.submitting ? "保存中…" : "保存租户配置"}
              </Button>
              {save.result ? <Badge variant="success">已保存</Badge> : null}
              {save.error ? <span className="text-destructive text-xs">{save.error.message}</span> : null}
            </div>

            <TestResultCard ok={test.result?.ok} data={test.result?.steps} title="管线步骤" error={test.result?.error} />
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}