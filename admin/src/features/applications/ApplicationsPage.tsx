import { useState } from "react";
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { adminEndpoints } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";

export function ApplicationsPage() {
  const { activeTenantId } = useActiveTenant();
  const applications = useAsync((signal) => adminEndpoints.listTenantApplications(activeTenantId, signal), [activeTenantId]);
  const [name, setName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [createdKey, setCreatedKey] = useState<string>();
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const create = useMutation<Awaited<ReturnType<typeof adminEndpoints.createTenantApplication>>>();
  const remove = useMutation();

  async function createApplication(): Promise<void> {
    const result = await create.submit(() => adminEndpoints.createTenantApplication({ name }, activeTenantId));
    if (result === undefined) return;
    setCreatedKey(result.key);
    setCopyStatus("idle");
    setName("");
    setIsCreating(false);
    applications.reload();
  }

  async function deleteApplication(id: string): Promise<void> {
    const result = await remove.submit(() => adminEndpoints.deleteTenantApplication(id, activeTenantId));
    if (result !== undefined) applications.reload();
  }

  async function copyCreatedKey(): Promise<void> {
    if (createdKey === undefined) return;
    try {
      await copyText(createdKey);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  return (
    <>
      <PageHeader title="应用" description="创建应用密钥，为外部服务提供受租户范围限制的会话访问能力。" />
      <div className="mt-5 max-w-4xl space-y-5">
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-4">
              <div>
                <CardTitle><KeyRound size={16} className="mr-1 inline" />应用密钥</CardTitle>
                <CardDescription>密钥只在创建后显示一次。请立即复制并保存到服务端环境变量。</CardDescription>
              </div>
              <Button size="sm" onClick={() => setIsCreating(true)}><Plus size={15} />添加应用</Button>
            </div>
          </CardHeader>
          <CardContent>
            <AsyncBoundary loading={applications.loading} error={applications.error} data={applications.data} onRetry={applications.reload}>
              {(rows) => rows.length === 0 ? (
                <p className="py-8 text-sm text-muted-foreground">还没有应用。创建一个应用以生成 API Key。</p>
              ) : (
                <div className="divide-y rounded-lg border">
                  {rows.map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-4 p-4">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2"><span className="font-medium">{item.name}</span><Badge variant={item.active ? "outline" : "secondary"}>{item.active ? "启用" : "已停用"}</Badge></div>
                        <div className="mt-1 font-mono text-xs text-muted-foreground">{item.keyPrefix}...</div>
                        <div className="mt-1 text-xs text-muted-foreground">创建于 {new Date(item.createdAt).toLocaleString()}，最后使用 {item.lastUsedAt ? new Date(item.lastUsedAt).toLocaleString() : "暂无"}</div>
                      </div>
                       <Button variant="outline" size="sm" disabled={remove.submitting} onClick={() => void deleteApplication(item.id)}><Trash2 size={14} />删除</Button>

                    </div>
                  ))}
                </div>
              )}
            </AsyncBoundary>
          </CardContent>
        </Card>
      </div>
      <Dialog open={isCreating} onClose={() => setIsCreating(false)} title="添加应用" description="填写应用名称后自动生成 API Key。" footer={<><Button variant="outline" onClick={() => setIsCreating(false)}>取消</Button><Button disabled={!name.trim() || create.submitting} onClick={() => void createApplication()}>{create.submitting ? "创建中" : "创建"}</Button></>}>
        <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：官网客服" autoFocus />
        {create.error ? <p className="mt-2 text-sm text-destructive">{create.error.message}</p> : null}
      </Dialog>
      <Dialog open={createdKey !== undefined} onClose={() => setCreatedKey(undefined)} title="保存 API Key" description="此密钥不会再次显示。" footer={<Button onClick={() => setCreatedKey(undefined)}>我已保存</Button>}>
        <div className="flex gap-2"><Input value={createdKey ?? ""} readOnly className="font-mono text-xs" /><Button variant="outline" onClick={() => void copyCreatedKey()}><Copy size={16} />{copyStatus === "copied" ? "已复制" : "复制"}</Button></div>
        {copyStatus === "failed" ? <p className="mt-2 text-xs text-destructive">复制失败，请手动选择并复制密钥。</p> : null}
        <p className="mt-3 text-xs text-muted-foreground">调用接口时在请求头中设置 <code>x-api-key</code>。</p>
      </Dialog>
    </>
  );
}

async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText !== undefined && window.isSecureContext) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!copied) throw new Error("copy_failed");
}
