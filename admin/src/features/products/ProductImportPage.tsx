import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import { FieldGroup, PageHeader } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { adminEndpoints } from "@/lib/endpoints";
import type { ProductImportJob } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";

export function ProductImportPage() {
  const navigate = useNavigate();
  const { activeTenantId } = useActiveTenant();
  const [name, setName] = useState("淘宝商品来源");
  const [url, setUrl] = useState("");
  const [maxItems, setMaxItems] = useState(80);
  const [categoryUrls, setCategoryUrls] = useState("");
  const [itemUrls, setItemUrls] = useState("");
  const [useCleaner, setUseCleaner] = useState(true);
  const capabilities = useAsync((signal) => adminEndpoints.listProductImportCapabilities(signal), []);
  const mutation = useMutation<ProductImportJob>();

  const submit = async () => {
    const job = await mutation.submit(() => adminEndpoints.runProductImport({
      kind: "taobao",
      name,
      url,
      config: {
        shopUrl: url,
        categoryUrls: splitLines(categoryUrls),
        itemUrls: splitLines(itemUrls),
        maxItems,
        useCleaner
      },
      status: "active"
    }, activeTenantId));
    if (job) navigate(`/products/import/${encodeURIComponent(job.id)}`);
  };

  return (
    <>
      <PageHeader title="商品 URL 导入" description="首期只启用淘宝。后台任务先生成预览，确认后再写入 products 表。" />
      <AsyncBoundary loading={capabilities.loading} error={capabilities.error} data={capabilities.data} onRetry={capabilities.reload}>
        {(rows) => (
          <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_320px]">
            <Card className="p-5 space-y-4">
              <FieldGroup label="来源平台">
                <div className="flex flex-wrap gap-2">
                  {rows.map((item) => (
                    <Badge key={item.kind} variant={item.enabled ? "success" : "outline"}>
                      {labelKind(item.kind)}{item.enabled ? "" : " · 即将支持"}
                    </Badge>
                  ))}
                </div>
              </FieldGroup>
              <FieldGroup label="来源名称"><Input value={name} onChange={(event) => setName(event.target.value)} /></FieldGroup>
              <FieldGroup label="店铺主页 URL"><Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://goodchip.taobao.com" /></FieldGroup>
              <FieldGroup label="最大商品数"><Input type="number" value={maxItems} onChange={(event) => setMaxItems(Number(event.target.value))} /></FieldGroup>
              <details className="rounded-lg border border-border p-4">
                <summary className="cursor-pointer text-sm font-medium">高级参数</summary>
                <div className="mt-4 space-y-4">
                  <FieldGroup label="分类 URL（每行一个）"><Textarea rows={4} value={categoryUrls} onChange={(event) => setCategoryUrls(event.target.value)} /></FieldGroup>
                  <FieldGroup label="单品 URL（每行一个）"><Textarea rows={4} value={itemUrls} onChange={(event) => setItemUrls(event.target.value)} /></FieldGroup>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={useCleaner} onChange={(event) => setUseCleaner(event.target.checked)} /> 启用 LLM 清洗（配置 ITEM_CLEANER_* 时生效）</label>
                </div>
              </details>
              {mutation.error ? <p className="text-sm text-destructive">{mutation.error.message}</p> : null}
              <Button variant="primary" onClick={submit} disabled={mutation.submitting || !url}>创建导入任务</Button>
            </Card>
            <Card className="p-5 h-fit">
              <div className="flex items-start gap-2 text-sm">
                <AlertTriangle size={16} className="mt-0.5 text-muted-foreground" />
                <p className="text-muted-foreground">淘宝登录态只读取服务端 `ITEM_SCRAPE_USER_DATA_DIR`，后台不会上传账号、密码或 Cookie。</p>
              </div>
            </Card>
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}

function splitLines(value: string): string[] {
  return value.split("\n").map((line) => line.trim()).filter(Boolean);
}

function labelKind(kind: string): string {
  return ({ taobao: "淘宝", jd: "京东", pdd: "拼多多", "1688": "1688", custom_text: "自定义内容" } as Record<string, string>)[kind] ?? kind;
}
