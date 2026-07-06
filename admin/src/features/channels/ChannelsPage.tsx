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
import { useAsync, useMutation, type AsyncState } from "@/lib/use-async";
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

type FeishuForm = {
  externalTenantId: string;
  status: "active" | "inactive";
  verificationToken: string;
  clearVerificationToken: boolean;
  appId: string;
  appSecret: string;
  clearAppCredentials: boolean;
  apiBaseUrl: string;
  receiveIdType: string;
  sendTimeoutMs: number;
};

type WecomKfForm = {
  status: "active" | "inactive";
  corpId: string;
  corpSecret: string;
  clearCorpCredentials: boolean;
  callbackToken: string;
  clearCallbackToken: boolean;
  encodingAesKey: string;
  clearEncodingAesKey: boolean;
  openKfId: string;
  apiBaseUrl: string;
  sendTimeoutMs: number;
};

export function ChannelsPage() {
  const { activeTenantId } = useActiveTenant();
  const [selectedChannel, setSelectedChannel] = useState("libredesk");
  const capabilities = useAsync((signal) => adminEndpoints.listChannelCapabilities(signal), []);
  const libredesk = useAsync((signal) => adminEndpoints.getChannelConfig("libredesk", activeTenantId, signal), [activeTenantId]);
  const feishu = useAsync((signal) => adminEndpoints.getChannelConfig("feishu", activeTenantId, signal), [activeTenantId]);
  const wecomKf = useAsync((signal) => adminEndpoints.getChannelConfig("wecom_kf", activeTenantId, signal), [activeTenantId]);

  useEffect(() => {
    const rows = capabilities.data ?? [];
    const selected = rows.find((item) => item.channel === selectedChannel);

    if (selected?.enabled === true) {
      return;
    }

    const firstEnabled = rows.find((item) => item.enabled);

    if (firstEnabled !== undefined) {
      setSelectedChannel(firstEnabled.channel);
    }
  }, [capabilities.data, selectedChannel]);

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
                  <button
                    key={item.channel}
                    type="button"
                    disabled={!item.enabled}
                    onClick={() => item.enabled && setSelectedChannel(item.channel)}
                    className={channelItemClass(item.channel === selectedChannel, item.enabled)}
                  >
                    <div>
                      <div className="text-sm font-medium">{item.label}</div>
                      {item.disabledReason ? <div className="text-xs text-muted-foreground">{item.disabledReason}</div> : null}
                    </div>
                    <Badge variant={item.enabled ? "success" : "outline"}>{item.enabled ? "可配置" : "禁用"}</Badge>
                  </button>
                ))}
              </div>
            </Card>
          )}
        </AsyncBoundary>
        <ChannelConfigPanel
          selectedChannel={selectedChannel}
          tenantId={activeTenantId}
          libredesk={libredesk}
          feishu={feishu}
          wecomKf={wecomKf}
        />
      </div>
    </>
  );
}

function ChannelConfigPanel({
  selectedChannel,
  tenantId,
  libredesk,
  feishu,
  wecomKf
}: {
  selectedChannel: string;
  tenantId?: string;
  libredesk: AsyncState<ChannelConfig>;
  feishu: AsyncState<ChannelConfig>;
  wecomKf: AsyncState<ChannelConfig>;
}) {
  if (selectedChannel === "feishu") {
    return (
      <AsyncBoundary loading={feishu.loading} error={feishu.error} data={feishu.data} onRetry={feishu.reload}>
        {(config) => <FeishuConfigForm config={config} tenantId={tenantId} onSaved={feishu.reload} />}
      </AsyncBoundary>
    );
  }

  if (selectedChannel === "wecom_kf") {
    return (
      <AsyncBoundary loading={wecomKf.loading} error={wecomKf.error} data={wecomKf.data} onRetry={wecomKf.reload}>
        {(config) => <WecomKfConfigForm config={config} tenantId={tenantId} onSaved={wecomKf.reload} />}
      </AsyncBoundary>
    );
  }

  return (
    <AsyncBoundary loading={libredesk.loading} error={libredesk.error} data={libredesk.data} onRetry={libredesk.reload}>
      {(config) => <LibredeskConfigForm config={config} tenantId={tenantId} onSaved={libredesk.reload} />}
    </AsyncBoundary>
  );
}

function channelItemClass(selected: boolean, enabled: boolean): string {
  const base = "flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition";

  if (!enabled) {
    return `${base} cursor-not-allowed border-border bg-muted/20 opacity-70`;
  }

  return selected
    ? `${base} border-primary bg-accent text-foreground shadow-sm`
    : `${base} border-border hover:bg-accent/70`;
}

function LibredeskConfigForm({ config, tenantId, onSaved }: { config: ChannelConfig; tenantId?: string; onSaved: () => void }) {
  const [form, setForm] = useState<LibredeskForm>(() => libredeskFormFromConfig(config));
  const mutation = useMutation<ChannelConfig>();

  useEffect(() => {
    setForm(libredeskFormFromConfig(config));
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
            <Input readOnly value={webhookPath("libredesk", config.tenantId)} />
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

function FeishuConfigForm({ config, tenantId, onSaved }: { config: ChannelConfig; tenantId?: string; onSaved: () => void }) {
  const [form, setForm] = useState<FeishuForm>(() => feishuFormFromConfig(config));
  const mutation = useMutation<ChannelConfig>();

  useEffect(() => {
    setForm(feishuFormFromConfig(config));
  }, [config]);

  const save = async () => {
    await mutation.submit(() => adminEndpoints.saveChannelConfig("feishu", {
      channel: "feishu",
      externalTenantId: emptyToNull(form.externalTenantId),
      status: form.status,
      config: {
        verificationToken: form.verificationToken || undefined,
        clearVerificationToken: form.clearVerificationToken,
        appId: form.appId || undefined,
        appSecret: form.appSecret || undefined,
        clearAppCredentials: form.clearAppCredentials,
        apiBaseUrl: form.apiBaseUrl || undefined,
        receiveIdType: form.receiveIdType || undefined,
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
          <h2 className="text-base font-semibold">飞书</h2>
          <p className="text-sm text-muted-foreground">用于自建应用机器人。飞书把用户消息推到回调入口，本系统再用应用凭证调用飞书消息 API 回复。</p>
        </div>
        <Badge variant={config.status === "active" ? "success" : "outline"}>{config.status}</Badge>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <FieldGroup label="启用状态">
          <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as FeishuForm["status"] })} className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm">
            <option value="active">启用</option>
            <option value="inactive">停用</option>
          </select>
        </FieldGroup>
        <FieldGroup label="请求超时（毫秒）" helper="本系统向飞书发送消息和获取 token 时使用。">
          <Input type="number" value={form.sendTimeoutMs} onChange={(event) => setForm({ ...form, sendTimeoutMs: Number(event.target.value) })} />
        </FieldGroup>
      </div>

      <ConfigSection
        title="1. 给飞书的事件回调入口"
        description="在飞书开放平台事件订阅中填写这个入口，并订阅 im.message.receive_v1。当前 MVP 先支持未加密事件。"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldGroup label="回调路径" helper="部署域名由当前环境决定，把完整域名加在路径前填写到飞书开放平台。">
            <Input readOnly value={webhookPath("feishu", config.tenantId)} />
          </FieldGroup>
          <FieldGroup label={config.hasVerificationToken ? "Verification Token（已配置）" : "Verification Token"} helper="用于校验飞书事件来源，留空表示保留已保存 token。">
            <Input type="password" value={form.verificationToken} onChange={(event) => setForm({ ...form, verificationToken: event.target.value })} />
          </FieldGroup>
          <FieldGroup label="飞书 Tenant Key" helper="可选。填写后可通过飞书 tenant_key 映射到当前租户。">
            <Input value={form.externalTenantId} onChange={(event) => setForm({ ...form, externalTenantId: event.target.value })} />
          </FieldGroup>
        </div>
      </ConfigSection>

      <ConfigSection
        title="2. 本系统发送消息到飞书"
        description="AI 生成回复后，本系统会先获取 tenant_access_token，再按 chat_id 调用飞书消息发送 API。"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldGroup label="App ID" helper="飞书自建应用的 App ID。">
            <Input value={form.appId} onChange={(event) => setForm({ ...form, appId: event.target.value })} />
          </FieldGroup>
          <FieldGroup label={config.hasAppCredentials ? "App Secret（已配置）" : "App Secret"} helper="留空表示保留已保存密钥。">
            <Input type="password" value={form.appSecret} onChange={(event) => setForm({ ...form, appSecret: event.target.value })} />
          </FieldGroup>
          <FieldGroup label="飞书 API 地址" helper="默认 https://open.feishu.cn，私有化环境才需要修改。">
            <Input value={form.apiBaseUrl} onChange={(event) => setForm({ ...form, apiBaseUrl: event.target.value })} placeholder="https://open.feishu.cn" />
          </FieldGroup>
          <FieldGroup label="接收 ID 类型" helper="当前入站消息会使用 chat_id 回复原会话。">
            <Input value={form.receiveIdType} onChange={(event) => setForm({ ...form, receiveIdType: event.target.value })} placeholder="chat_id" />
          </FieldGroup>
        </div>
      </ConfigSection>
      <div className="flex flex-col gap-2 text-sm text-muted-foreground md:flex-row md:items-center">
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.clearVerificationToken} onChange={(event) => setForm({ ...form, clearVerificationToken: event.target.checked })} /> 清除 Verification Token</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.clearAppCredentials} onChange={(event) => setForm({ ...form, clearAppCredentials: event.target.checked })} /> 清除 App 凭证</label>
      </div>
      {mutation.error ? <p className="text-sm text-destructive">{mutation.error.message}</p> : null}
      <Button variant="primary" onClick={save} disabled={mutation.submitting}>保存飞书配置</Button>
    </Card>
  );
}

function WecomKfConfigForm({ config, tenantId, onSaved }: { config: ChannelConfig; tenantId?: string; onSaved: () => void }) {
  const [form, setForm] = useState<WecomKfForm>(() => wecomKfFormFromConfig(config));
  const mutation = useMutation<ChannelConfig>();

  useEffect(() => {
    setForm(wecomKfFormFromConfig(config));
  }, [config]);

  const save = async () => {
    await mutation.submit(() => adminEndpoints.saveChannelConfig("wecom_kf", {
      channel: "wecom_kf",
      status: form.status,
      config: {
        corpId: form.corpId || undefined,
        corpSecret: form.corpSecret || undefined,
        clearCorpCredentials: form.clearCorpCredentials,
        callbackToken: form.callbackToken || undefined,
        clearCallbackToken: form.clearCallbackToken,
        encodingAesKey: form.encodingAesKey || undefined,
        clearEncodingAesKey: form.clearEncodingAesKey,
        openKfId: form.openKfId || undefined,
        apiBaseUrl: form.apiBaseUrl || undefined,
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
          <h2 className="text-base font-semibold">企业微信客服</h2>
          <p className="text-sm text-muted-foreground">用于微信客服 API 模式。企业微信推送加密事件，本系统拉取用户文本消息后用客服账号回复。</p>
        </div>
        <Badge variant={config.status === "active" ? "success" : "outline"}>{config.status}</Badge>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <FieldGroup label="启用状态">
          <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as WecomKfForm["status"] })} className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm">
            <option value="active">启用</option>
            <option value="inactive">停用</option>
          </select>
        </FieldGroup>
        <FieldGroup label="请求超时（毫秒）" helper="本系统向企业微信获取 token、拉取消息和发送消息时使用。">
          <Input type="number" value={form.sendTimeoutMs} onChange={(event) => setForm({ ...form, sendTimeoutMs: Number(event.target.value) })} />
        </FieldGroup>
      </div>

      <ConfigSection
        title="1. 给企业微信客服的回调入口"
        description="在企业微信微信客服 API 回调配置中填写这个入口。当前 MVP 支持加密 XML 事件、文本消息拉取和文本回复。"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldGroup label="回调路径" helper="部署域名由当前环境决定，把完整域名加在路径前填写到企业微信后台。">
            <Input readOnly value={webhookPath("wecom_kf", config.tenantId)} />
          </FieldGroup>
          <FieldGroup label={config.hasCallbackToken ? "Token（已配置）" : "Token"} helper="企业微信回调 Token，留空表示保留已保存值。">
            <Input type="password" value={form.callbackToken} onChange={(event) => setForm({ ...form, callbackToken: event.target.value })} />
          </FieldGroup>
          <FieldGroup label={config.hasEncodingAesKey ? "EncodingAESKey（已配置）" : "EncodingAESKey"} helper="企业微信回调加解密密钥，留空表示保留已保存值。">
            <Input type="password" value={form.encodingAesKey} onChange={(event) => setForm({ ...form, encodingAesKey: event.target.value })} />
          </FieldGroup>
          <FieldGroup label="OpenKF ID" helper="客服账号 ID。回调事件中未带 OpenKfId 时使用。">
            <Input value={form.openKfId} onChange={(event) => setForm({ ...form, openKfId: event.target.value })} placeholder="wkxxxxxxxx" />
          </FieldGroup>
        </div>
      </ConfigSection>

      <ConfigSection
        title="2. 本系统发送消息到企业微信客服"
        description="本系统使用 CorpID 与 Secret 获取 access_token，再调用 kf/sync_msg 和 kf/send_msg 完成文本收发。"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldGroup label="CorpID" helper="企业微信 CorpID。">
            <Input value={form.corpId} onChange={(event) => setForm({ ...form, corpId: event.target.value })} />
          </FieldGroup>
          <FieldGroup label={config.hasCorpCredentials ? "Corp Secret（已配置）" : "Corp Secret"} helper="自建应用 Secret，留空表示保留已保存值。">
            <Input type="password" value={form.corpSecret} onChange={(event) => setForm({ ...form, corpSecret: event.target.value })} />
          </FieldGroup>
          <FieldGroup label="企业微信 API 地址" helper="默认 https://qyapi.weixin.qq.com，私有化环境才需要修改。">
            <Input value={form.apiBaseUrl} onChange={(event) => setForm({ ...form, apiBaseUrl: event.target.value })} placeholder="https://qyapi.weixin.qq.com" />
          </FieldGroup>
        </div>
      </ConfigSection>
      <div className="flex flex-col gap-2 text-sm text-muted-foreground md:flex-row md:items-center">
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.clearCallbackToken} onChange={(event) => setForm({ ...form, clearCallbackToken: event.target.checked })} /> 清除 Token</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.clearEncodingAesKey} onChange={(event) => setForm({ ...form, clearEncodingAesKey: event.target.checked })} /> 清除 EncodingAESKey</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.clearCorpCredentials} onChange={(event) => setForm({ ...form, clearCorpCredentials: event.target.checked })} /> 清除 Corp 凭证</label>
      </div>
      {mutation.error ? <p className="text-sm text-destructive">{mutation.error.message}</p> : null}
      <Button variant="primary" onClick={save} disabled={mutation.submitting}>保存企业微信客服配置</Button>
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

function webhookPath(channel: string, tenantId: string): string {
  return `/api/channels/${channel}/${tenantId}/webhook`;
}

function libredeskFormFromConfig(config: ChannelConfig): LibredeskForm {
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

function feishuFormFromConfig(config: ChannelConfig): FeishuForm {
  return {
    externalTenantId: config.externalTenantId ?? "",
    status: config.status === "active" ? "active" : "inactive",
    verificationToken: "",
    clearVerificationToken: false,
    appId: typeof config.config.appId === "string" ? config.config.appId : "",
    appSecret: "",
    clearAppCredentials: false,
    apiBaseUrl: typeof config.config.apiBaseUrl === "string" ? config.config.apiBaseUrl : "",
    receiveIdType: typeof config.config.receiveIdType === "string" ? config.config.receiveIdType : "chat_id",
    sendTimeoutMs: typeof config.config.sendTimeoutMs === "number" ? config.config.sendTimeoutMs : 10_000
  };
}

function wecomKfFormFromConfig(config: ChannelConfig): WecomKfForm {
  return {
    status: config.status === "active" ? "active" : "inactive",
    corpId: typeof config.config.corpId === "string" ? config.config.corpId : "",
    corpSecret: "",
    clearCorpCredentials: false,
    callbackToken: "",
    clearCallbackToken: false,
    encodingAesKey: "",
    clearEncodingAesKey: false,
    openKfId: typeof config.config.openKfId === "string" ? config.config.openKfId : "",
    apiBaseUrl: typeof config.config.apiBaseUrl === "string" ? config.config.apiBaseUrl : "",
    sendTimeoutMs: typeof config.config.sendTimeoutMs === "number" ? config.config.sendTimeoutMs : 10_000
  };
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}
