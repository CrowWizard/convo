import { PageHeader, FieldGroup } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { adminEndpoints } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { useEffect, useState } from "react";

export function BusinessContextPage() {
  const { activeTenantId } = useActiveTenant();
  const { data, loading, error, reload } = useAsync(
    (signal) => adminEndpoints.getTenantBusinessContext(activeTenantId, signal),
    [activeTenantId]
  );
  const save = useMutation();
  const [businessContext, setBusinessContext] = useState("");

  useEffect(() => {
    if (data) setBusinessContext(data.businessContext);
  }, [data]);

  return (
    <>
      <PageHeader
        title="业务上下文"
        description="告诉系统当前租户的业务范围、客户表达习惯和意图识别边界。"
      />
      <AsyncBoundary loading={loading} error={error} data={data} onRetry={reload}>
        {(context) => (
          <Card className="mt-5 max-w-3xl">
            <CardHeader>
              <CardTitle>租户业务说明</CardTitle>
              <CardDescription>该内容会作为 Intento 意图识别的业务背景。不要填写密钥、Token 或客户隐私。</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <FieldGroup label="业务上下文" helper="建议描述产品类型、典型客户问法、业务边界和不应识别的场景。">
                <Textarea
                  rows={10}
                  value={businessContext}
                  onChange={(event) => setBusinessContext(event.target.value)}
                  placeholder="例如：这是一个商品售前客服系统，主要处理 AI API 商品咨询、库存查询、价格咨询、批量采购、售后退换货和技术支持。用户常用口语提问，可能只说产品名或型号。"
                  className="resize-y"
                />
              </FieldGroup>
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  disabled={save.submitting}
                  onClick={() => save.submit(() => adminEndpoints.putTenantBusinessContext({ businessContext }, activeTenantId))}
                >
                  {save.submitting ? "保存中..." : "保存业务上下文"}
                </Button>
                {save.result ? <Badge variant="success">已保存</Badge> : null}
                {save.error ? <span className="text-xs text-destructive">{save.error.message}</span> : null}
              </div>
              <p className="text-xs text-muted-foreground">当前租户：{context.tenantId} · 最近更新：{context.updatedAt}</p>
            </CardContent>
          </Card>
        )}
      </AsyncBoundary>
    </>
  );
}
