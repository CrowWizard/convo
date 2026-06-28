import { useEffect, useState } from "react";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints, type KnowledgeProviderConfig } from "@/lib/endpoints";
import { PageHeader, FieldGroup } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { SecretField } from "@/components/secret-field";
import { TestResultCard } from "@/components/test-result";
import { Save, PlayCircle } from "lucide-react";
import type { ProviderTestResult } from "@/lib/contracts";

const defaultConfig = (tenantId: string): KnowledgeProviderConfig => ({
  tenantId,
  endpoint: "",
  apiKey: undefined,
  topK: 3,
  timeoutMs: 10_000,
  extra: {}
});

export function KnowledgeProviderPage() {
  const { activeTenantId } = useActiveTenant();
  const tenantId = activeTenantId ?? "default";
  const { data, loading, error, reload } = useAsync(() =>
    adminEndpoints.getKnowledgeProvider(activeTenantId).catch(() => defaultConfig(tenantId)),
    [tenantId]
  );
  const save = useMutation<KnowledgeProviderConfig>();
  const test = useMutation<ProviderTestResult>();
  const [config, setConfig] = useState<KnowledgeProviderConfig | undefined>(undefined);
  const [query, setQuery] = useState("");

  useEffect(() => { if (data) setConfig(data); }, [data]);

  return (
    <>
      <PageHeader title="Knowledge Provider" description="检索端点 / topK / 超时配与检索试运行。" />
      <AsyncBoundary loading={loading} error={error} data={config} onRetry={reload}>
        {(c) => (
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card>
              <CardHeader>
                <CardTitle>Provider 配置</CardTitle>
                <CardDescription>租户：{c.tenantId}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <FieldGroup label="Endpoint" htmlFor="kb-endpoint">
                    <Input id="kb-endpoint" value={c.endpoint} onChange={(e) => setConfig({ ...c, endpoint: e.target.value })} placeholder="https://kb.example.com/search" />
                  </FieldGroup>
                  <FieldGroup label="API Key">
                    <SecretField value={c.apiKey ?? ""} placeholder="未配置" onChange={(e) => setConfig({ ...c, apiKey: e.target.value })} />
                  </FieldGroup>
                  <FieldGroup label="Top K">
                    <Input type="number" value={c.topK} onChange={(e) => setConfig({ ...c, topK: Number(e.target.value) })} />
                  </FieldGroup>
                  <FieldGroup label="Timeout (ms)">
                    <Input type="number" value={c.timeoutMs} onChange={(e) => setConfig({ ...c, timeoutMs: Number(e.target.value) })} />
                  </FieldGroup>
                  <div className="md:col-span-2">
                    <FieldGroup label="Extra (JSON)">
                      <Textarea rows={3} className="resize-y font-mono text-xs"
                        value={JSON.stringify(c.extra, null, 2)}
                        onChange={(e) => { try { setConfig({ ...c, extra: JSON.parse(e.target.value) }); } catch { /* keep */ } }}
                      />
                    </FieldGroup>
                  </div>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <Button variant="primary" size="sm" disabled={save.submitting}
                    onClick={() => { const casted: KnowledgeProviderConfig = { ...c, tenantId }; void save.submit(() => adminEndpoints.putKnowledgeProvider(casted, activeTenantId)); }}>
                    <Save size={14} /> {save.submitting ? "保存中…" : "保存"}
                  </Button>
                  {save.result ? <Badge variant="success">已保存</Badge> : null}
                  {save.error ? <span className="text-destructive text-xs">{save.error.message}</span> : null}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>试运行检索</CardTitle>
                <CardDescription>使用当前配置在 dry-run 下检索</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <FieldGroup label="Query">
                  <Textarea rows={3} className="resize-y" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="输入检索问题" />
                </FieldGroup>
                <Button variant="primary" size="sm" disabled={!query.trim() || test.submitting}
                  onClick={() => test.submit(() => adminEndpoints.testKnowledge({ query }, activeTenantId))}>
                  <PlayCircle size={14} /> {test.submitting ? "检索中…" : "试运行"}
                </Button>
                <TestResultCard
                  ok={test.result?.ok}
                  latencyMs={test.result?.latencyMs}
                  error={test.result?.error ?? test.error?.message}
                  data={test.result?.data}
                  title="检索结果"
                />
              </CardContent>
            </Card>
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}
