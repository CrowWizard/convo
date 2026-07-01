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
import type { AdminAccount, TenantTestResult } from "@/lib/contracts";
import { useAuth } from "@/lib/auth";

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
          <FieldGroup label="唯一用户名" helper="租户的机器 ID，创建后作为 tenantId 使用。建议小写英文、数字和短横线，例如 customer-a。">
            <Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="customer-a" />
          </FieldGroup>
          {create.error ? <p className="text-destructive text-xs">{create.error.message}</p> : null}
          <Button variant="primary" size="sm" disabled={!name || !slug || create.submitting}
            onClick={async () => {
              const res = await create.submit(() => adminEndpoints.postTenant({
                name, slug, status: "active", envJson: {}, flowOverrides: [], adapterBinding: "intento", llmProviderId: null, knowledgeProviderId: null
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
  const { account } = useAuth();
  const { data, loading, error, reload } = useAsync(() => adminEndpoints.getTenant(id));
  const save = useMutation<TenantDetail>();
  const test = useMutation<TenantTestResult>();
  const [detail, setDetail] = useState<TenantDetail | undefined>(undefined);

  useEffect(() => { if (data) setDetail(data); }, [data]);

  return (
    <>
      <PageHeader title={detail ? detail.name : "租户"} description="租户基础信息、运行健康检查与高级运行设置。"
        actions={
          <>
            <Link to="/tenants" className={buttonClasses("outline", "sm")}><ArrowLeft size={14} /> 返回</Link>
            {detail ? <Badge variant={detail.status === "active" ? "success" : detail.status === "paused" ? "draft" : "destructive"}>{detail.status}</Badge> : null}
          </>
        } />
      <AsyncBoundary loading={loading} error={error} data={detail} onRetry={reload}>
        {(t) => (
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card className="shadow-sm">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle>基础信息</CardTitle>
                    <CardDescription>维护租户名称、运行状态和系统识别名。</CardDescription>
                  </div>
                  <Badge variant={t.status === "active" ? "success" : t.status === "paused" ? "draft" : "destructive"}>{t.status}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-lg border border-border bg-muted/30 p-4">
                  <div className="text-xs font-medium text-muted-foreground">Tenant ID</div>
                  <div className="mt-1 break-all font-mono text-sm text-foreground">{t.id}</div>
                  <p className="mt-2 text-xs text-muted-foreground">唯一用户名创建后固定，用于运行时数据隔离和 API 查询。</p>
                </div>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <FieldGroup label="租户名称">
                    <Input value={t.name} onChange={(e) => setDetail({ ...t, name: e.target.value })} />
                  </FieldGroup>
                  <FieldGroup label="状态">
                    <Select value={t.status} onChange={(e) => setDetail({ ...t, status: e.target.value as TenantDetail["status"] })}>
                      <option value="active">active</option>
                      <option value="paused">paused</option>
                      <option value="disabled">disabled</option>
                    </Select>
                  </FieldGroup>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>健康检查</CardTitle>
                <CardDescription>当前只验证租户存在和无副作用 dry-run，不会真实发送消息。</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <Button variant="primary" size="sm" disabled={test.submitting}
                  onClick={() => test.submit(() => adminEndpoints.testTenant(t.id))}>
                  <PlayCircle size={14} /> {test.submitting ? "检查中…" : "运行健康检查"}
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

            {account?.role === "platform_admin" ? <TenantAccountsCard tenantId={t.id} tenantName={t.name} /> : null}

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>高级设置</CardTitle>
                <CardDescription>仅在需要调试运行策略时使用。Provider 和 Channel 配置请到独立页面维护。</CardDescription>
              </CardHeader>
              <CardContent>
                <details className="rounded-lg border border-border p-4">
                  <summary className="cursor-pointer text-sm font-medium">展开 Adapter、Flow 覆盖和高级变量</summary>
                  <div className="mt-4 flex flex-col gap-5">
                    <FieldGroup label="Adapter 绑定" helper="默认使用 intento；如果 INTENTO_* 未配置完整，运行时会自动降级为 rule。">
                      <Select value={t.adapterBinding ?? ""} onChange={(e) => setDetail({ ...t, adapterBinding: (e.target.value || null) as TenantDetail["adapterBinding"] })}>
                        <option value="">默认（intento）</option>
                        <option value="rule">rule</option>
                        <option value="intento">intento</option>
                      </Select>
                    </FieldGroup>

                    <div className="flex flex-col gap-3">
                      <div>
                        <h3 className="text-sm font-medium">Flow 覆盖</h3>
                        <p className="text-xs text-muted-foreground">当前运行时暂未读取该配置，保留给后续固定 Flow 版本使用。</p>
                      </div>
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
                    </div>

                    <FieldGroup label="高级变量" helper="明文保存。不要填写密钥；敏感配置请使用 Provider 或 Channels 页面。">
                      <Textarea rows={6} className="resize-y font-mono text-xs"
                        value={JSON.stringify(t.envJson, null, 2)}
                        onChange={(e) => { try { setDetail({ ...t, envJson: JSON.parse(e.target.value) }); } catch { /* keep */ } }}
                      />
                    </FieldGroup>
                  </div>
                </details>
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

            <TestResultCard ok={test.result?.ok} data={test.result?.steps} title="健康检查步骤" error={test.result?.error} />
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}

function TenantAccountsCard({ tenantId, tenantName }: { tenantId: string; tenantName: string }) {
  const accounts = useAsync((signal) => adminEndpoints.listAccounts(tenantId, signal), [tenantId]);
  const create = useMutation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState(tenantName);
  const accountRows = accounts.data ?? [];
  const hasTenantAdmin = accountRows.some((row) => row.role === "tenant_admin");

  useEffect(() => {
    setDisplayName((current) => current.trim().length === 0 ? tenantName : current);
  }, [tenantName]);

  const createAccount = async () => {
    if (hasTenantAdmin) return;
    const result = await create.submit(() => adminEndpoints.createAccount({
      email,
      password,
      role: "tenant_admin",
      tenantId,
      status: "active",
      displayName: displayName.trim() || tenantName
    }));

    if (result) {
      setEmail("");
      setPassword("");
      setDisplayName(tenantName);
      accounts.reload();
    }
  };

  return (
    <Card className="shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle>租户登录账号</CardTitle>
        <CardDescription>绑定当前租户的后台登录凭据。租户管理员登录后只能访问自己的租户。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <AsyncBoundary loading={accounts.loading} error={accounts.error} data={accounts.data} onRetry={accounts.reload}>
          {(rows) => (
            <div className="flex flex-col gap-2">
              {rows.length === 0 ? <p className="text-xs text-muted-foreground">暂无租户管理员账号。</p> : null}
              {rows.map((row) => (
                <TenantAccountRow key={row.id} account={row} onSaved={accounts.reload} />
              ))}
            </div>
          )}
        </AsyncBoundary>

        {!hasTenantAdmin ? (
          <div className="rounded-lg border border-border bg-muted/30 p-4">
            <div className="mb-3">
              <h3 className="text-sm font-medium">创建登录凭据</h3>
              <p className="mt-1 text-xs text-muted-foreground">显示名默认使用租户名称，后续可在账号行内编辑。</p>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <FieldGroup label="登录邮箱"><Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="admin@customer.com" /></FieldGroup>
              <FieldGroup label="显示名"><Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={tenantName} /></FieldGroup>
              <FieldGroup label="初始密码" helper="至少 8 位。创建后让租户管理员首次登录后修改。">
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少 8 位" />
              </FieldGroup>
            </div>
            {create.error ? <p className="mt-3 text-xs text-destructive">{create.error.message}</p> : null}
            <Button className="mt-4" variant="primary" size="sm" disabled={!email || password.length < 8 || create.submitting} onClick={createAccount}>
              创建租户管理员
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function TenantAccountRow({ account, onSaved }: { account: AdminAccount; onSaved: () => void }) {
  const [displayName, setDisplayName] = useState(account.displayName);
  const save = useMutation<AdminAccount>();

  useEffect(() => setDisplayName(account.displayName), [account.displayName]);

  const saveDisplayName = async () => {
    const result = await save.submit(() => adminEndpoints.updateAccount(account.id, { displayName }));
    if (result) onSaved();
  };

  return (
    <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{account.email}</div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant={account.status === "active" ? "success" : "outline"}>{account.status}</Badge>
            <span>{account.role}</span>
          </div>
        </div>
        {save.result ? <Badge variant="success">已保存</Badge> : null}
      </div>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
        <FieldGroup label="显示名">
          <Input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="租户名称" />
        </FieldGroup>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={save.submitting || displayName === account.displayName} onClick={saveDisplayName}>保存名称</Button>
          {save.error ? <span className="text-xs text-destructive">{save.error.message}</span> : null}
        </div>
      </div>
    </div>
  );
}
