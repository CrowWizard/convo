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

type KnowledgeProviderDraft = {
  tenantId: string;
  endpoint: string;
  apiKey: string;
  topK: string;
  timeoutMs: string;
  extraJson: string;
};

const emptyDraft = (tenantId: string): KnowledgeProviderDraft => ({
  tenantId,
  endpoint: "",
  apiKey: "",
  topK: "",
  timeoutMs: "",
  extraJson: ""
});

function toDraft(config: KnowledgeProviderConfig): KnowledgeProviderDraft {
  return {
    tenantId: config.tenantId,
    endpoint: config.endpoint,
    apiKey: config.apiKey ?? "",
    topK: String(config.topK),
    timeoutMs: String(config.timeoutMs),
    extraJson: Object.keys(config.extra).length > 0 ? JSON.stringify(config.extra, null, 2) : ""
  };
}

export function KnowledgeProviderPage() {
  const { activeTenantId } = useActiveTenant();
  const tenantId = activeTenantId ?? "";
  const { data, loading, error, reload } = useAsync(() =>
    adminEndpoints.getKnowledgeProvider(activeTenantId).then(toDraft).catch(() => emptyDraft(tenantId)),
    [tenantId]
  );
  const save = useMutation<KnowledgeProviderConfig>();
  const test = useMutation<ProviderTestResult>();
  const [config, setConfig] = useState<KnowledgeProviderDraft | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [formError, setFormError] = useState<string | undefined>(undefined);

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
                    <SecretField value={c.apiKey} placeholder="未配置" onChange={(e) => setConfig({ ...c, apiKey: e.target.value })} />
                  </FieldGroup>
                  <FieldGroup label="Top K">
                    <Input type="number" value={c.topK} onChange={(e) => setConfig({ ...c, topK: e.target.value })} placeholder="例如：3" />
                  </FieldGroup>
                  <FieldGroup label="Timeout (ms)">
                    <Input type="number" value={c.timeoutMs} onChange={(e) => setConfig({ ...c, timeoutMs: e.target.value })} placeholder="例如：10000" />
                  </FieldGroup>
                  <div className="md:col-span-2">
                    <FieldGroup label="Extra (JSON)" helper="没有额外参数时留空。只有外部 RAG 服务要求 collection、namespace、rerank 等参数时才填写。">
                      <Textarea rows={3} className="resize-y font-mono text-xs"
                        value={c.extraJson}
                        onChange={(e) => setConfig({ ...c, extraJson: e.target.value })}
                        placeholder={'{\n  "collection": "pest_control",\n  "namespace": "tenant_abc",\n  "rerank": true\n}'}
                      />
                    </FieldGroup>
                  </div>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <Button variant="primary" size="sm" disabled={save.submitting}
                    onClick={() => {
                      const parsed = parseDraft(c, tenantId);
                      if (typeof parsed === "string") {
                        setFormError(parsed);
                        return;
                      }
                      setFormError(undefined);
                      void save.submit(() => adminEndpoints.putKnowledgeProvider(parsed, activeTenantId));
                    }}>
                    <Save size={14} /> {save.submitting ? "保存中…" : "保存"}
                  </Button>
                  {save.result ? <Badge variant="success">已保存</Badge> : null}
                  {save.error ? <span className="text-destructive text-xs">{save.error.message}</span> : null}
                  {formError ? <span className="text-destructive text-xs">{formError}</span> : null}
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

function parseDraft(draft: KnowledgeProviderDraft, tenantId: string): KnowledgeProviderConfig | string {
  const topK = Number(draft.topK);
  const timeoutMs = Number(draft.timeoutMs);
  if (draft.endpoint.trim().length === 0) return "请填写 Endpoint";
  if (!Number.isInteger(topK) || topK <= 0) return "Top K 必须是正整数";
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) return "Timeout 必须是正整数";
  let extra: Record<string, unknown> = {};
  if (draft.extraJson.trim().length > 0) {
    try {
      const parsed = JSON.parse(draft.extraJson) as unknown;
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return "Extra 必须是 JSON 对象";
      extra = parsed as Record<string, unknown>;
    } catch {
      return "Extra 不是有效 JSON";
    }
  }
  return {
    tenantId,
    endpoint: draft.endpoint.trim(),
    apiKey: draft.apiKey.trim() || undefined,
    topK,
    timeoutMs,
    extra
  };
}
