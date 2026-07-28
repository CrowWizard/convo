import { useEffect, useState } from "react";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints, type IntentRouting } from "@/lib/endpoints";
import { FieldGroup, PageHeader } from "@/components/page";
import { AsyncBoundary, LoadingState } from "@/components/state-view";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { TestResultCard } from "@/components/test-result";
import { Plus, Route, Save, Trash2, PlayCircle } from "lucide-react";
import type { IntentRecognizeResult } from "@/lib/contracts";
import { appendIntentRule } from "./intent-rules";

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
      <PageHeader title="Intents" description="系统级意图路由表。Intento HTTP 连接由后端统一配置，业务上下文由租户维护。" actions={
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
  const updateRule = (idx: number, patch: Partial<IntentRouting["rules"][number]>) => {
    onRules(routing.rules.map((rule, current) => current === idx ? { ...rule, ...patch } : rule));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>意图路由规则</CardTitle>
        <CardDescription>默认使用 Intento。每条规则建议只写一个业务意图，示例每行一条。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-4">
          {routing.rules.map((rule, idx) => (
            <div key={rule.id} className="rounded-lg border border-border bg-background p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="grid flex-1 gap-3 md:grid-cols-[minmax(0,1fr)_180px]">
                  <FieldGroup label="意图代码" helper="例如 service_inquiry，Flow 的 intent 需要和这里一致。">
                    <Input
                      value={rule.intent}
                      onChange={(e) => updateRule(idx, { intent: e.target.value })}
                      placeholder="service_inquiry"
                    />
                  </FieldGroup>
                  <FieldGroup label="Adapter">
                    <Select
                      value={rule.adapter}
                      onChange={(e) => updateRule(idx, {
                        adapter: e.target.value as IntentRouting["rules"][number]["adapter"]
                      })}
                    >
                      <option value="intento">intento</option>
                      <option value="rule">rule</option>
                    </Select>
                  </FieldGroup>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="删除规则"
                  onClick={() => onRules(routing.rules.filter((_, i) => i !== idx))}
                >
                  <Trash2 size={16} className="text-muted-foreground" />
                </Button>
              </div>
              <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
                <FieldGroup label="识别提示" helper="告诉 LLM 命中这个意图后要优先确认什么。">
                  <Textarea
                    value={rule.replyHint ?? ""}
                    onChange={(e) => updateRule(idx, { replyHint: e.target.value || undefined })}
                    rows={4}
                    placeholder="识别为服务咨询。先确认客户需求，再收集地址、面积、时间和联系方式。"
                    className="resize-y"
                  />
                </FieldGroup>
                <FieldGroup label="客户示例" helper="每行一条，写客户真实会说的话。">
                  <Textarea
                     value={rule.examples.join("\n")}
                     onChange={(e) => updateRule(idx, { examples: e.target.value.split("\n") })}
                     onBlur={(e) => updateRule(idx, { examples: e.target.value.split("\n").filter((example) => example.trim().length > 0) })}
                    rows={6}
                    placeholder={"家里有蟑螂怎么办\n想预约上门服务\n这个怎么收费"}
                    className="resize-y"
                  />
                </FieldGroup>
              </div>
            </div>
          ))}
        </div>
        <Button
          variant="outline" size="sm"
          onClick={() => onRules(appendIntentRule(routing.rules))}
        >
          <Plus size={14} /> 新增规则
        </Button>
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
