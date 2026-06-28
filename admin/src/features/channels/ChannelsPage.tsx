import { useEffect, useState } from "react";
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
      <PageHeader title="Channels" description="租户渠道接入配置。密钥保存后不回显，只显示是否已配置。" />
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
          <p className="text-sm text-muted-foreground">Webhook URL 使用 `/api/channels/libredesk/{tenantId}/webhook`，也可通过 inbox 或 external tenant 解析。</p>
        </div>
        <Badge variant={config.status === "active" ? "success" : "outline"}>{config.status}</Badge>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <FieldGroup label="状态">
          <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as LibredeskForm["status"] })} className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm">
            <option value="active">active</option>
            <option value="inactive">inactive</option>
          </select>
        </FieldGroup>
        <FieldGroup label="External Tenant ID" helper="可对应 Libredesk 租户头或外部租户标识。">
          <Input value={form.externalTenantId} onChange={(event) => setForm({ ...form, externalTenantId: event.target.value })} />
        </FieldGroup>
        <FieldGroup label="Inbox ID" helper="用于从 webhook body 自动定位租户。">
          <Input value={form.inboxId} onChange={(event) => setForm({ ...form, inboxId: event.target.value })} />
        </FieldGroup>
        <FieldGroup label="API Base URL">
          <Input value={form.apiBaseUrl} onChange={(event) => setForm({ ...form, apiBaseUrl: event.target.value })} placeholder="https://libredesk.example" />
        </FieldGroup>
        <FieldGroup label="Send Timeout MS">
          <Input type="number" value={form.sendTimeoutMs} onChange={(event) => setForm({ ...form, sendTimeoutMs: Number(event.target.value) })} />
        </FieldGroup>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <FieldGroup label={config.hasWebhookSecret ? "Webhook Secret（已配置）" : "Webhook Secret"} helper="留空表示保留已保存密钥。">
          <Input type="password" value={form.webhookSecret} onChange={(event) => setForm({ ...form, webhookSecret: event.target.value })} />
        </FieldGroup>
        <FieldGroup label={config.hasApiCredentials ? "API Key（已配置）" : "API Key"} helper="留空表示保留已保存凭证。">
          <Input type="password" value={form.apiKey} onChange={(event) => setForm({ ...form, apiKey: event.target.value })} />
        </FieldGroup>
        <FieldGroup label={config.hasApiCredentials ? "API Secret（已配置）" : "API Secret"} helper="与 API Key 配套保存。">
          <Input type="password" value={form.apiSecret} onChange={(event) => setForm({ ...form, apiSecret: event.target.value })} />
        </FieldGroup>
      </div>
      <div className="flex flex-col gap-2 text-sm text-muted-foreground md:flex-row md:items-center">
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.clearWebhookSecret} onChange={(event) => setForm({ ...form, clearWebhookSecret: event.target.checked })} /> 清除 webhook secret</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.clearApiCredentials} onChange={(event) => setForm({ ...form, clearApiCredentials: event.target.checked })} /> 清除 API 凭证</label>
      </div>
      {mutation.error ? <p className="text-sm text-destructive">{mutation.error.message}</p> : null}
      <Button variant="primary" onClick={save} disabled={mutation.submitting}>保存 Libredesk 配置</Button>
    </Card>
  );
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
