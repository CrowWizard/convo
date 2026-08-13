import {useAsync, useMutation} from "@/lib/use-async";
import {adminEndpoints} from "@/lib/endpoints";
import {PageHeader} from "@/components/page";
import {AsyncBoundary} from "@/components/state-view";
import {Card, CardContent, CardHeader, CardTitle, CardDescription} from "@/components/ui/card";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {TestResultCard} from "@/components/test-result";
import {PlayCircle} from "lucide-react";
import type {PlatformLlmStatus, ProviderTestResult} from "@/lib/contracts";

export function LlmProviderPage() {
  const status = useAsync((signal) => adminEndpoints.getPlatformLlmStatus(signal), []);

  return (
    <>
      <PageHeader
        title="平台 LLM"
        description="所有租户共享平台统一配置。模型连接由环境变量或 Secret Manager 管理，后台不保存 API Key。"
      />
      <AsyncBoundary loading={status.loading} error={status.error} data={status.data} onRetry={status.reload}>
        {(data) => (
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
            <ConnectionCard title="Intento 意图识别" target="intent" connection={data.intent} />
            <ConnectionCard title="CustomerChat 自由回复" target="customer_chat" connection={data.customerChat} />
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}

function ConnectionCard({
  title,
  target,
  connection
}: {
  title: string;
  target: "intent" | "customer_chat";
  connection: PlatformLlmStatus["intent"];
}) {
  const test = useMutation<ProviderTestResult>();

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle>{title}</CardTitle>
            <CardDescription>{target === "intent" ? "验证 Responses、Streaming 与 strict JSON Schema" : "验证 Responses 与 Streaming"}</CardDescription>
          </div>
          <Badge variant={connection.configured ? "success" : "destructive"}>
            {connection.configured ? "已配置" : "未配置"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="space-y-3 text-sm">
          <StatusRow label="Model" value={connection.model ?? "未配置"} />
          <StatusRow label="API Base URL" value={connection.baseURL} />
          <StatusRow label="API Key" value={connection.hasApiKey ? "已通过 Secret 配置" : "未配置"} />
          <StatusRow label="能力要求" value={connection.capabilities.join(" / ")} />
        </dl>
        <Button
          variant="primary"
          size="sm"
          disabled={!connection.configured || test.submitting}
          onClick={() => test.submit(() => adminEndpoints.testPlatformLlm({target}))}
        >
          <PlayCircle size={14} /> {test.submitting ? "检查中..." : "运行真实健康检查"}
        </Button>
        <TestResultCard
          pending={test.submitting}
          ok={test.result?.ok}
          latencyMs={test.result?.latencyMs}
          error={test.result?.error ?? test.error?.message}
          data={test.result?.data}
          title="连接检查结果"
        />
      </CardContent>
    </Card>
  );
}

function StatusRow({label, value}: {label: string; value: string}) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-all font-mono text-xs text-foreground">{value}</dd>
    </div>
  );
}
