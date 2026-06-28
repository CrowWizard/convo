import { useEffect, useState } from "react";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints, type IntentRouting } from "@/lib/endpoints";
import { PageHeader, FieldGroup } from "@/components/page";
import { AsyncBoundary, LoadingState } from "@/components/state-view";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/misc";
import { SecretField } from "@/components/secret-field";
import { TestResultCard } from "@/components/test-result";
import { Plus, Route, Save, Trash2, PlayCircle } from "lucide-react";
import type { IntentRecognizeResult } from "@/lib/contracts";

export function IntentsPage() {
  const { activeTenantId } = useActiveTenant();
  const { data, loading, error, reload } = useAsync(
    (signal) => adminEndpoints.getIntentRouting(activeTenantId, signal),
    [activeTenantId]
  );
  const [routing, setRouting] = useState<IntentRouting | undefined>(undefined);
  const save = useMutation<IntentRouting>();
  const recognize = useMutation<IntentRecognizeResult>();

  useEffect(() => {
    if (data) setRouting(data);
  }, [data]);

  return (
    <>
      <PageHeader title="Intents" description="意图路由表与 Adapter 配置；保存前可试运行意图识别。" actions={
        <Button variant="outline" size="sm" onClick={reload}>刷新</Button>
      } />
      <AsyncBoundary loading={loading} error={error} data={routing} onRetry={reload}>
        {(r) => (
          <div className="mt-5 flex flex-col gap-5">
            <Card>
              <CardHeader>
                <CardTitle><Route size={14} className="mr-1 inline" /> 默认 Adapter</CardTitle>
                <CardDescription>未命中规则的文本由默认 Adapter 处理</CardDescription>
              </CardHeader>
              <CardContent>
                <Select
                  value={r.defaultAdapter}
                  onChange={(e) => setRouting({ ...r, defaultAdapter: e.target.value as IntentRouting["defaultAdapter"] })}
                  className="w-48"
                >
                  <option value="rule">Rule（规则）</option>
                  <option value="intento">Intento（LLM HTTP）</option>
                </Select>
              </CardContent>
            </Card>

            <IntentRulesCard routing={r} onRules={(rules) => setRouting({ ...r, rules })} />

            <IntentoConfigCard routing={r} onChange={(intento) => setRouting({ ...r, intento })} />

            <RecognizeTestCard
              recognize={recognize}
              tenantId={activeTenantId}
              defaultAdapter={r.defaultAdapter}
            />

            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                size="md"
                disabled={!routing || save.submitting}
                onClick={async () => {
                  if (!routing) return;
                  await save.submit(() => adminEndpoints.putIntentRouting(routing, activeTenantId));
                }}
              >
                <Save size={14} /> {save.submitting ? "保存中…" : "保存路由"}
              </Button>
              {save.result ? <Badge variant="success">已保存</Badge> : null}
              {save.error ? <span className="text-destructive text-xs">{save.error.message}</span> : null}
            </div>
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}

function IntentRulesCard({
  routing, onRules
}: {
  routing: IntentRouting;
  onRules: (rules: IntentRouting["rules"]) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>意图路由规则</CardTitle>
        <CardDescription>每条规则由意图、Adapter、示例与可选 replyHint 组成</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-2">
          {routing.rules.map((rule, idx) => (
            <div key={rule.id} className="grid grid-cols-1 gap-3 rounded-md border border-border p-3 md:grid-cols-[160px_minmax(0,1fr)_140px_minmax(0,1fr)_40px]">
              <Input
                value={rule.intent}
                onChange={(e) => onRules(routing.rules.map((r, i) => i === idx ? { ...r, intent: e.target.value } : r))}
                placeholder="intent_code"
              />
              <Select
                value={rule.adapter}
                onChange={(e) => onRules(routing.rules.map((r, i) => i === idx ? { ...r, adapter: e.target.value as IntentRouting["rules"][number]["adapter"] } : r))}
              >
                <option value="rule">rule</option>
                <option value="intento">intento</option>
              </Select>
              <Input
                value={rule.replyHint ?? ""}
                onChange={(e) => onRules(routing.rules.map((r, i) => i === idx ? { ...r, replyHint: e.target.value || undefined } : r))}
                placeholder="replyHint"
              />
              <Textarea
                value={rule.examples.join("\n")}
                onChange={(e) => onRules(routing.rules.map((r, i) => i === idx ? { ...r, examples: e.target.value.split("\n").filter(Boolean) } : r))}
                rows={2}
                placeholder="示例（每行一条）"
                className="resize-y"
              />
              <Button variant="ghost" size="icon" aria-label="删除规则"
                onClick={() => onRules(routing.rules.filter((_, i) => i !== idx))}>
                <Trash2 size={16} className="text-muted-foreground" />
              </Button>
            </div>
          ))}
        </div>
        <Button
          variant="outline" size="sm"
          onClick={() => onRules([...routing.rules, { id: crypto.randomUUID(), intent: "", adapter: "rule", examples: [], replyHint: undefined }])}
        >
          <Plus size={14} /> 新增规则
        </Button>
      </CardContent>
    </Card>
  );
}

function IntentoConfigCard({
  routing, onChange
}: { routing: IntentRouting; onChange: (next: IntentRouting["intento"]) => void }) {
  const i = routing.intento;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Intento HTTP Adapter</CardTitle>
        <CardDescription>LLM 意图识别端点配置；敏感项不回显明文</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FieldGroup label="Model" htmlFor="intento-model">
            <Input id="intento-model" value={i.model} onChange={(e) => onChange({ ...i, model: e.target.value })} placeholder="gpt-4o-mini" />
          </FieldGroup>
          <FieldGroup label="Base URL" htmlFor="intento-base">
            <Input id="intento-base" value={i.baseURL ?? ""} onChange={(e) => onChange({ ...i, baseURL: e.target.value })} placeholder="https://api.example.com/v1" />
          </FieldGroup>
          <FieldGroup label="API Key" helper="保存前不会回显真实值">
            <SecretField value={i.apiKey ?? ""} placeholder="未配置" onChange={(e) => onChange({ ...i, apiKey: e.target.value })} />
          </FieldGroup>
          <FieldGroup label="Temperature">
            <Input type="number" step="0.1" value={i.temperature ?? 0} onChange={(e) => onChange({ ...i, temperature: Number(e.target.value) })} />
          </FieldGroup>
          <FieldGroup label="Max Attempts">
            <Input type="number" value={i.maxAttempts ?? 1} onChange={(e) => onChange({ ...i, maxAttempts: Number(e.target.value) })} />
          </FieldGroup>
          <FieldGroup label="Query Expansion">
            <div className="flex h-9 items-center">
              <Switch checked={i.queryExpansion ?? false} onChange={(v) => onChange({ ...i, queryExpansion: v })} label="query expansion" />
            </div>
          </FieldGroup>
          <div className="md:col-span-2">
            <FieldGroup label="Project Description">
              <Textarea value={i.projectDescription} onChange={(e) => onChange({ ...i, projectDescription: e.target.value })} rows={4} className="resize-y" />
            </FieldGroup>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function RecognizeTestCard({
  recognize, defaultAdapter, tenantId
}: { recognize: ReturnType<typeof useMutation<IntentRecognizeResult>>; defaultAdapter: IntentRouting["defaultAdapter"]; tenantId?: string }) {
  const [text, setText] = useState("");
  const [adapter, setAdapter] = useState(defaultAdapter);

  return (
    <Card>
      <CardHeader>
        <CardTitle>试运行意图识别</CardTitle>
        <CardDescription>按当前路由配置在 dry-run 下识别意图</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="输入测试文本…" className="resize-y" />
        <div className="flex items-center gap-2">
          <Select value={adapter} onChange={(e) => setAdapter(e.target.value as IntentRouting["defaultAdapter"])} className="w-40">
            <option value="rule">rule</option>
            <option value="intento">intento</option>
          </Select>
          <Button
            variant="primary" size="sm" disabled={!text.trim() || recognize.submitting}
            onClick={() => recognize.submit(() => adminEndpoints.recognizeIntent({ text, adapter }, tenantId))}
          >
            <PlayCircle size={14} /> {recognize.submitting ? "识别中…" : "试运行"}
          </Button>
        </div>
        {recognize.submitting ? <LoadingState label="识别中…" /> : null}
        <TestResultCard
          ok={recognize.result?.ok}
          latencyMs={recognize.result?.latencyMs}
          error={recognize.result?.error ?? recognize.error?.message}
          data={recognize.result ? {
            intent: recognize.result.intent,
            confidence: recognize.result.confidence,
            data: recognize.result.data,
            replyHint: recognize.result.replyHint
          } : undefined}
          title="意图识别结果"
        />
      </CardContent>
    </Card>
  );
}
