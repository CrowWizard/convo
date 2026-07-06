import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { MessageSquare } from "lucide-react";
import { FieldGroup, PageHeader } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { adminEndpoints, type ChannelConfig } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";

type LibredeskForm = {
  externalTenantId: string;
  inboxId: string;
  status: "active" | "inactive";
  webhookSecret: string;
  clearWebhookSecret: boolean;
  apiBaseUrl: string;
  apiKey: string;
  apiSecret: string;
  clearApiCredentials: boolean;
  sendTimeoutMs: number;
};

export function ChannelsPage() {
  const { activeTenantId } = useActiveTenant();
  const capabilities = useAsync((signal) => adminEndpoints.listChannelCapabilities(signal), []);
  const libredesk = useAsync((signal) => adminEndpoints.getChannelConfig("libredesk", activeTenantId, signal), [activeTenantId]);

  return (
    <>
      <PageHeader title="渠道" description="配置第三方客服系统的入站回调与出站发送凭证。密钥保存后不回显，只显示是否已配置。" />
      <div className="mt-5 grid gap-5 lg:grid-cols-[320px_1fr]">
        <AsyncBoundary loading={capabilities.loading} error={capabilities.error} data={capabilities.data} onRetry={capabilities.reload}>
          {(rows) => (
            <Card className="p-5 h-fit">
              <div className="flex items-center gap-2 font-medium"><MessageSquare size={16} /> 渠道能力</div>
              <div className="mt-4 flex flex-col gap-2">
                {rows.map((item) => (
                  <div key={item.channel} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
                    <div>
                      <div className="text-sm font-medium">{item.label}</div>
                      {item.disabledReason ? <div className="text-xs text-muted-foreground">{item.disabledReason}</div> : null}
                    </div>
                    <Badge variant={item.enabled ? "success" : "outline"}>{item.enabled ? "可配置" : "禁用"}</Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </AsyncBoundary>
        <AsyncBoundary loading={libredesk.loading} error={libredesk.error} data={libredesk.data} onRetry={libredesk.reload}>
          {(config) => <LibredeskConfigForm config={config} tenantId={activeTenantId} onSaved={libredesk.reload} />}
        </AsyncBoundary>
      </div>
    </>
  );
}

function LibredeskConfigForm({ config, tenantId, onSaved }: { config: ChannelConfig; tenantId?: string; onSaved: () => void }) {
  const [form, setForm] = useState<LibredeskForm>(() => formFromConfig(config));
  const mutation = useMutation<ChannelConfig>();

  useEffect(() => {
    setForm(formFromConfig(config));
  }, [config]);

  const save = async () => {
    await mutation.submit(() => adminEndpoints.saveChannelConfig("libredesk", {
      channel: "libredesk",
      externalTenantId: emptyToNull(form.externalTenantId),
      inboxId: emptyToNull(form.inboxId),
      status: form.status,
      config: {
        webhookSecret: form.webhookSecret || undefined,
        clearWebhookSecret: form.clearWebhookSecret,
        apiBaseUrl: form.apiBaseUrl || undefined,
        apiKey: form.apiKey || undefined,
        apiSecret: form.apiSecret || undefined,
        clearApiCredentials: form.clearApiCredentials,
        sendTimeoutMs: form.sendTimeoutMs,
        extra: {}
      }
    }, tenantId));
    onSaved();
  };

  return (
    <Card className="p-5 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold">Libredesk</h2>
          <p className="text-sm text-muted-foreground">分两步配置：先把回调入口和签名密钥给 Libredesk，再填写本系统发消息时调用 Libredesk 的接口与凭证。</p>
        </div>
        <Badge variant={config.status === "active" ? "success" : "outline"}>{config.status}</Badge>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <FieldGroup label="启用状态">
          <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as LibredeskForm["status"] })} className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm">
            <option value="active">启用</option>
            <option value="inactive">停用</option>
          </select>
        </FieldGroup>
        <FieldGroup label="请求超时（毫秒）" helper="本系统向 Libredesk 发送消息时使用。">
          <Input type="number" value={form.sendTimeoutMs} onChange={(event) => setForm({ ...form, sendTimeoutMs: Number(event.target.value) })} />
        </FieldGroup>
      </div>

      <ConfigSection
        title="1. 给 Libredesk 的回调入口"
        description="Libredesk 收到用户消息后调用这个入口。本系统用签名密钥校验请求来源，密钥不会作为 URL 参数传输。"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldGroup label="回调路径" helper="部署域名由当前环境决定，把完整域名加在路径前提供给 Libredesk。">
            <Input readOnly value={webhookPath(config.tenantId)} />
          </FieldGroup>
          <FieldGroup label={config.hasWebhookSecret ? "签名密钥（已配置）" : "签名密钥"} helper="用于校验 x-libredesk-signature，留空表示保留已保存密钥。">
            <Input type="password" value={form.webhookSecret} onChange={(event) => setForm({ ...form, webhookSecret: event.target.value })} />
          </FieldGroup>
          <FieldGroup label="Libredesk 租户标识" helper="可对应 x-libredesk-tenant-id 或外部租户标识，无法通过路径固定租户时使用。">
            <Input value={form.externalTenantId} onChange={(event) => setForm({ ...form, externalTenantId: event.target.value })} />
          </FieldGroup>
          <FieldGroup label="Inbox ID" helper="用于从 webhook body 自动定位租户。">
            <Input value={form.inboxId} onChange={(event) => setForm({ ...form, inboxId: event.target.value })} />
          </FieldGroup>
        </div>
      </ConfigSection>

      <ConfigSection
        title="2. 本系统发送消息到 Libredesk"
        description="AI 生成回复后，本系统会调用 Libredesk 会话消息接口，并使用 API Key 与 API Secret 做 Basic Auth。"
      >
        <div className="grid gap-4 md:grid-cols-3">
          <FieldGroup label="Libredesk API 地址" helper="例如 https://libredesk.example，不包含 /api/v1。">
            <Input value={form.apiBaseUrl} onChange={(event) => setForm({ ...form, apiBaseUrl: event.target.value })} placeholder="https://libredesk.example" />
          </FieldGroup>
          <FieldGroup label={config.hasApiCredentials ? "API Key（已配置）" : "API Key"} helper="留空表示保留已保存凭证。">
            <Input type="password" value={form.apiKey} onChange={(event) => setForm({ ...form, apiKey: event.target.value })} />
          </FieldGroup>
          <FieldGroup label={config.hasApiCredentials ? "API Secret（已配置）" : "API Secret"} helper="与 API Key 配套保存。">
            <Input type="password" value={form.apiSecret} onChange={(event) => setForm({ ...form, apiSecret: event.target.value })} />
          </FieldGroup>
        </div>
      </ConfigSection>
      <div className="flex flex-col gap-2 text-sm text-muted-foreground md:flex-row md:items-center">
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.clearWebhookSecret} onChange={(event) => setForm({ ...form, clearWebhookSecret: event.target.checked })} /> 清除签名密钥</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.clearApiCredentials} onChange={(event) => setForm({ ...form, clearApiCredentials: event.target.checked })} /> 清除 API 凭证</label>
      </div>
      {mutation.error ? <p className="text-sm text-destructive">{mutation.error.message}</p> : null}
      <Button variant="primary" onClick={save} disabled={mutation.submitting}>保存 Libredesk 配置</Button>
    </Card>
  );
}

function ConfigSection({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-muted/20 p-4">
      <div className="mb-4 max-w-3xl">
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

function webhookPath(tenantId: string): string {
  return `/api/channels/libredesk/${tenantId}/webhook`;
}

function formFromConfig(config: ChannelConfig): LibredeskForm {
  return {
    externalTenantId: config.externalTenantId ?? "",
    inboxId: config.inboxId ?? "",
    status: config.status === "active" ? "active" : "inactive",
    webhookSecret: "",
    clearWebhookSecret: false,
    apiBaseUrl: typeof config.config.apiBaseUrl === "string" ? config.config.apiBaseUrl : "",
    apiKey: "",
    apiSecret: "",
    clearApiCredentials: false,
    sendTimeoutMs: typeof config.config.sendTimeoutMs === "number" ? config.config.sendTimeoutMs : 10_000
  };
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}
