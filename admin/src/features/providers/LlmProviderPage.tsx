import { useEffect, useState } from "react";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints, type LlmProviderConfig } from "@/lib/endpoints";
import { PageHeader, FieldGroup } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SecretField } from "@/components/secret-field";
import { Textarea } from "@/components/ui/input";
import { TestResultCard } from "@/components/test-result";
import { Save, PlayCircle } from "lucide-react";
import type { ProviderTestResult } from "@/lib/contracts";

const defaultConfig = (tenantId: string): LlmProviderConfig => ({
  tenantId,
  endpoint: "",
  model: "",
  apiKey: undefined,
  timeoutMs: 10_000,
  temperature: undefined,
  extra: {}
});

export function LlmProviderPage() {
  const { activeTenantId } = useActiveTenant();
  const tenantId = activeTenantId ?? "default";
  const { data, loading, error, reload } = useAsync(() =>
    adminEndpoints.getLlmProvider(activeTenantId).catch(() => defaultConfig(tenantId)),
    [tenantId]
  );
  const save = useMutation<LlmProviderConfig>();
  const test = useMutation<ProviderTestResult>();
  const [config, setConfig] = useState<LlmProviderConfig | undefined>(undefined);
  const [text, setText] = useState("");
  const [slots, setSlots] = useState("product_spec");

  useEffect(() => { if (data) setConfig(data); }, [data]);

  return (
    <>
      <PageHeader title="LLM Slot Provider" description="HTTP 端点 / 模型 / 超时 / Key 配置与槽位提取试运行。" />
      <AsyncBoundary loading={loading} error={error} data={config} onRetry={reload}>
        {(c) => (
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card>
              <CardHeader>
                <CardTitle>Provider 配置</CardTitle>
                <CardDescription>租户：{c.tenantId}　敏感项不回显明文</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <FieldGroup label="Endpoint" htmlFor="llm-endpoint">
                    <Input id="llm-endpoint" value={c.endpoint} onChange={(e) => setConfig({ ...c, endpoint: e.target.value })} placeholder="https://api.openai.com/v1/chat/completions" />
                  </FieldGroup>
                  <FieldGroup label="Model">
                    <Input value={c.model} onChange={(e) => setConfig({ ...c, model: e.target.value })} placeholder="gpt-4o-mini" />
                  </FieldGroup>
                  <FieldGroup label="API Key" helper="保存后回显为掩码占位">
                    <SecretField value={c.apiKey ?? ""} placeholder="未配置" onChange={(e) => setConfig({ ...c, apiKey: e.target.value })} />
                  </FieldGroup>
                  <FieldGroup label="Timeout (ms)">
                    <Input type="number" value={c.timeoutMs} onChange={(e) => setConfig({ ...c, timeoutMs: Number(e.target.value) })} />
                  </FieldGroup>
                  <FieldGroup label="Temperature">
                    <Input type="number" step="0.1" value={c.temperature ?? 0} onChange={(e) => setConfig({ ...c, temperature: Number(e.target.value) })} />
                  </FieldGroup>
                  <div className="md:col-span-2">
                    <FieldGroup label="Extra (JSON)">
                      <Textarea
                        rows={3} className="resize-y font-mono text-xs"
                        value={JSON.stringify(c.extra, null, 2)}
                        onChange={(e) => { try { setConfig({ ...c, extra: JSON.parse(e.target.value) }); } catch { /* keep */ } }}
                      />
                    </FieldGroup>
                  </div>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <Button variant="primary" size="sm" disabled={save.submitting}
                    onClick={() => { const casted: LlmProviderConfig = { ...c, tenantId }; void save.submit(() => adminEndpoints.putLlmProvider(casted, activeTenantId)); }}>
                    <Save size={14} /> {save.submitting ? "保存中…" : "保存"}
                  </Button>
                  {save.result ? <Badge variant="success">已保存</Badge> : null}
                  {save.error ? <span className="text-destructive text-xs">{save.error.message}</span> : null}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>试运行槽位提取</CardTitle>
                <CardDescription>使用当前配置在 dry-run 下提取槽位</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <FieldGroup label="输入文本">
                  <Textarea rows={3} className="resize-y" value={text} onChange={(e) => setText(e.target.value)} placeholder="我需要 Claude 的通道" />
                </FieldGroup>
                <FieldGroup label="槽位名称（逗号分隔）">
                  <Input value={slots} onChange={(e) => setSlots(e.target.value)} placeholder="product_spec,quantity_hint" />
                </FieldGroup>
                <Button variant="primary" size="sm" disabled={!text.trim() || test.submitting}
                  onClick={() => test.submit(() => adminEndpoints.testLlmSlot({ text, slots: slots.split(",").map((s) => s.trim()).filter(Boolean) }, activeTenantId))}>
                  <PlayCircle size={14} /> {test.submitting ? "提取中…" : "试运行"}
                </Button>
                <TestResultCard
                  ok={test.result?.ok}
                  latencyMs={test.result?.latencyMs}
                  error={test.result?.error ?? test.error?.message}
                  data={test.result?.data}
                  title="槽位提取结果"
                />
              </CardContent>
            </Card>
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}
