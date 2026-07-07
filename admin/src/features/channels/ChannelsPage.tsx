import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { MessageSquare } from "lucide-react";
import { FieldGroup, PageHeader } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { adminEndpoints, type ChannelConfig } from "@/lib/endpoints";
import { useAsync, useMutation, type AsyncState } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";

type LibredeskForm = {
  status: "active" | "inactive";
  webhookSecret: string;
  apiBaseUrl: string;
  apiKey: string;
  apiSecret: string;
  sendTimeoutMs: number;
};

type OmnipulseForm = {
  status: "active" | "inactive";
  webhookSecret: string;
  apiBaseUrl: string;
  apiSecret: string;
  sendTimeoutMs: number;
};

type FeishuForm = {
  externalTenantId: string;
  status: "active" | "inactive";
  mode: "webhook" | "websocket";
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
  const omnipulse = useAsync((signal) => adminEndpoints.getChannelConfig("omnipulse", activeTenantId, signal), [activeTenantId]);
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
                    <Badge variant={channelBadge(item.channel, item.enabled, libredesk.data, omnipulse.data, feishu.data, wecomKf.data).variant}>
                      {channelBadge(item.channel, item.enabled, libredesk.data, omnipulse.data, feishu.data, wecomKf.data).label}
                    </Badge>
                  </button>
                ))}
              </div>
            </Card>
          )}
        </AsyncBoundary>
        <div className="min-w-0 min-h-[720px]">
          <ChannelConfigPanel
            selectedChannel={selectedChannel}
            tenantId={activeTenantId}
            libredesk={libredesk}
            omnipulse={omnipulse}
            feishu={feishu}
            wecomKf={wecomKf}
          />
        </div>
      </div>
    </>
  );
}

function ChannelConfigPanel({
  selectedChannel,
  tenantId,
  libredesk,
  omnipulse,
  feishu,
  wecomKf
}: {
  selectedChannel: string;
  tenantId?: string;
  libredesk: AsyncState<ChannelConfig>;
  omnipulse: AsyncState<ChannelConfig>;
  feishu: AsyncState<ChannelConfig>;
  wecomKf: AsyncState<ChannelConfig>;
}) {
  if (selectedChannel === "omnipulse") {
    return (
      <AsyncBoundary loading={omnipulse.loading} error={omnipulse.error} data={omnipulse.data} onRetry={omnipulse.reload}>
        {(config) => <OmnipulseConfigForm config={config} tenantId={tenantId} onSaved={omnipulse.reload} />}
      </AsyncBoundary>
    );
  }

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

function channelBadge(
  channel: string,
  enabled: boolean,
  libredesk?: ChannelConfig,
  omnipulse?: ChannelConfig,
  feishu?: ChannelConfig,
  wecomKf?: ChannelConfig
): { label: string; variant: "success" | "outline" } {
  if (!enabled) {
    return { label: "不可配置", variant: "outline" };
  }

  const config = channel === "libredesk" ? libredesk : channel === "omnipulse" ? omnipulse : channel === "feishu" ? feishu : channel === "wecom_kf" ? wecomKf : undefined;
  return config?.status === "active" ? { label: "启用", variant: "success" } : { label: "禁用", variant: "outline" };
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
      status: form.status,
      config: {
        webhookSecret: form.webhookSecret || undefined,
        apiBaseUrl: form.apiBaseUrl || undefined,
        apiKey: form.apiKey || undefined,
        apiSecret: form.apiSecret || undefined,
        sendTimeoutMs: form.sendTimeoutMs,
        extra: {}
      }
    }, tenantId));
    onSaved();
  };

  const generateWebhookSecret = () => {
    setForm({ ...form, webhookSecret: generateSecret() });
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
          <FieldGroup label={config.hasWebhookSecret ? "签名密钥（已配置）" : "签名密钥"} helper={maskedConfigValue(config, "webhookSecretMasked") ?? "用于校验 x-libredesk-signature，保存后只显示脱敏值。"}>
            <SecretActionInput
              value={form.webhookSecret}
              channel="libredesk"
              tenantId={tenantId}
              secretField="webhookSecret"
              onChange={(value) => setForm({ ...form, webhookSecret: value })}
              onGenerate={generateWebhookSecret}
              placeholder={maskedConfigValue(config, "webhookSecretMasked") ?? "请输入签名密钥"}
            />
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
          <FieldGroup label={config.hasApiCredentials ? "API Key（已配置）" : "API Key"} helper={maskedConfigValue(config, "apiKeyMasked") ?? "保存后只显示脱敏值。"}>
            <Input type="password" value={form.apiKey} onChange={(event) => setForm({ ...form, apiKey: event.target.value })} placeholder={maskedConfigValue(config, "apiKeyMasked") ?? "请输入 API Key"} />
          </FieldGroup>
          <FieldGroup label={config.hasApiCredentials ? "API Secret（已配置）" : "API Secret"} helper={maskedConfigValue(config, "apiSecretMasked") ?? "保存后只显示脱敏值。"}>
            <Input type="password" value={form.apiSecret} onChange={(event) => setForm({ ...form, apiSecret: event.target.value })} placeholder={maskedConfigValue(config, "apiSecretMasked") ?? "请输入 API Secret"} />
          </FieldGroup>
        </div>
      </ConfigSection>
      {mutation.error ? <p className="text-sm text-destructive">{mutation.error.message}</p> : null}
      <Button variant="primary" onClick={save} disabled={mutation.submitting}>保存 Libredesk 配置</Button>
    </Card>
  );
}

function OmnipulseConfigForm({ config, tenantId, onSaved }: { config: ChannelConfig; tenantId?: string; onSaved: () => void }) {
  const [form, setForm] = useState<OmnipulseForm>(() => omnipulseFormFromConfig(config));
  const mutation = useMutation<ChannelConfig>();

  useEffect(() => {
    setForm(omnipulseFormFromConfig(config));
  }, [config]);

  const save = async () => {
    await mutation.submit(() => adminEndpoints.saveChannelConfig("omnipulse", {
      channel: "omnipulse",
      status: form.status,
      config: {
        webhookSecret: form.webhookSecret || undefined,
        apiBaseUrl: form.apiBaseUrl || undefined,
        apiSecret: form.apiSecret || undefined,
        sendTimeoutMs: form.sendTimeoutMs,
        extra: {}
      }
    }, tenantId));
    onSaved();
  };

  const generateWebhookSecret = () => {
    setForm({ ...form, webhookSecret: generateSecret() });
  };

  return (
    <Card className="p-5 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold">OmniPulse</h2>
          <p className="text-sm text-muted-foreground">配置 OmniPulse 消息入站回调与本系统回复 WhatsApp 客户时调用的 OmniPulse API。</p>
        </div>
        <Badge variant={config.status === "active" ? "success" : "outline"}>{config.status}</Badge>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <FieldGroup label="启用状态">
          <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as OmnipulseForm["status"] })} className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm">
            <option value="active">启用</option>
            <option value="inactive">停用</option>
          </select>
        </FieldGroup>
        <FieldGroup label="请求超时（毫秒）" helper="本系统向 OmniPulse 发送消息时使用。">
          <Input type="number" value={form.sendTimeoutMs} onChange={(event) => setForm({ ...form, sendTimeoutMs: Number(event.target.value) })} />
        </FieldGroup>
      </div>

      <ConfigSection
        title="1. 给 OmniPulse 的回调入口"
        description="OmniPulse 收到 WhatsApp 用户消息后调用这个入口。本系统用签名密钥校验 X-OmniPulse-Signature，密钥不会作为 URL 参数传输。"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldGroup label="回调路径" helper="部署域名由当前环境决定，把完整域名加在路径前填写到 OmniPulse Settings。">
            <Input readOnly value={webhookPath("omnipulse", config.tenantId)} />
          </FieldGroup>
          <FieldGroup label={config.hasWebhookSecret ? "Webhook Secret（已配置）" : "Webhook Secret"} helper={maskedConfigValue(config, "webhookSecretMasked") ?? "用于校验 sha256 HMAC 签名，保存后只显示脱敏值。"}>
            <SecretActionInput
              value={form.webhookSecret}
              channel="omnipulse"
              tenantId={tenantId}
              secretField="webhookSecret"
              onChange={(value) => setForm({ ...form, webhookSecret: value })}
              onGenerate={generateWebhookSecret}
              placeholder={maskedConfigValue(config, "webhookSecretMasked") ?? "请输入 Webhook Secret"}
            />
          </FieldGroup>
        </div>
      </ConfigSection>

      <ConfigSection
        title="2. 本系统发送消息到 OmniPulse"
        description="AI 生成回复后，本系统调用 /v1/sessions/{session_id}/messages/text，并使用 account API secret 做 Bearer 认证。"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldGroup label="OmniPulse API 地址" helper="例如 https://omnipulse.example，不包含 /v1。">
            <Input value={form.apiBaseUrl} onChange={(event) => setForm({ ...form, apiBaseUrl: event.target.value })} placeholder="https://omnipulse.example" />
          </FieldGroup>
          <FieldGroup label={config.hasApiCredentials ? "OmniPulse Secret（已配置）" : "OmniPulse Secret"} helper={maskedConfigValue(config, "apiSecretMasked") ?? "Settings 中生成或设置的 account API secret。"}>
            <Input type="password" value={form.apiSecret} onChange={(event) => setForm({ ...form, apiSecret: event.target.value })} placeholder={maskedConfigValue(config, "apiSecretMasked") ?? "请输入 OmniPulse Secret"} />
          </FieldGroup>
        </div>
      </ConfigSection>
      {mutation.error ? <p className="text-sm text-destructive">{mutation.error.message}</p> : null}
      <Button variant="primary" onClick={save} disabled={mutation.submitting}>保存 OmniPulse 配置</Button>
    </Card>
  );
}

function FeishuConfigForm({ config, tenantId, onSaved }: { config: ChannelConfig; tenantId?: string; onSaved: () => void }) {
  const [form, setForm] = useState<FeishuForm>(() => feishuFormFromConfig(config));
  const [sendTest, setSendTest] = useState({ receiveId: "", content: "飞书发送测试" });
  const mutation = useMutation<ChannelConfig>();
  const wsAction = useMutation<Awaited<ReturnType<typeof adminEndpoints.connectFeishuWs>>>();
  const sendTestMutation = useMutation<Awaited<ReturnType<typeof adminEndpoints.sendFeishuTestMessage>>>();
  const wsStatus = useAsync((signal) => adminEndpoints.getFeishuWsStatus(tenantId, signal), [tenantId]);

  useEffect(() => {
    setForm(feishuFormFromConfig(config));
  }, [config]);

  useEffect(() => {
    if (form.mode !== "websocket") {
      return;
    }

    const timer = window.setInterval(() => wsStatus.reload(), 5_000);
    return () => window.clearInterval(timer);
  }, [form.mode, wsStatus.reload]);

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
        mode: form.mode,
        extra: {}
      }
    }, tenantId));
    onSaved();
  };

  const connectWs = async () => {
    await wsAction.submit(() => adminEndpoints.connectFeishuWs({
      status: form.status,
      mode: form.mode,
      appId: form.appId || undefined,
      appSecret: form.appSecret || undefined,
      apiBaseUrl: form.apiBaseUrl || undefined
    }, tenantId));
    wsStatus.reload();
  };

  const disconnectWs = async () => {
    await wsAction.submit(() => adminEndpoints.disconnectFeishuWs(tenantId) as ReturnType<typeof adminEndpoints.connectFeishuWs>);
    wsStatus.reload();
  };

  const testFeishuSend = async () => {
    await sendTestMutation.submit(() => adminEndpoints.sendFeishuTestMessage({
      ...sendTest,
      receiveIdType: feishuReceiveIdType(form.receiveIdType)
    }, tenantId));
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
        <FieldGroup label="接入模式" helper="长连接模式不需要公网 Webhook 域名，适合测试服和内网环境。">
          <select value={form.mode} onChange={(event) => setForm({ ...form, mode: event.target.value as FeishuForm["mode"] })} className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm">
            <option value="webhook">HTTP Webhook</option>
            <option value="websocket">长连接</option>
          </select>
        </FieldGroup>
        <FieldGroup label="请求超时（毫秒）" helper="本系统向飞书发送消息和获取 token 时使用。">
          <Input type="number" value={form.sendTimeoutMs} onChange={(event) => setForm({ ...form, sendTimeoutMs: Number(event.target.value) })} />
        </FieldGroup>
      </div>

      <ConfigSection
        title="1. 飞书应用凭证"
        description="长连接收消息和发送回复都使用同一组飞书自建应用凭证。"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldGroup label="App ID" helper="飞书开放平台自建应用的 App ID。">
            <Input value={form.appId} onChange={(event) => setForm({ ...form, appId: event.target.value })} />
          </FieldGroup>
          <FieldGroup label={config.hasAppCredentials ? "App Secret（已配置）" : "App Secret"} helper={maskedSecret(config) ?? "保存后只显示脱敏值，连接时需要重新输入完整密钥。"}>
            <Input type="password" value={form.appSecret} onChange={(event) => setForm({ ...form, appSecret: event.target.value })} placeholder={maskedSecret(config) ?? "请输入 App Secret"} />
          </FieldGroup>
        </div>
      </ConfigSection>

      {form.mode === "webhook" ? (
        <ConfigSection
          title="2. 给飞书的事件回调入口"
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
      ) : (
        <ConfigSection
          title="2. 飞书长连接"
          description="服务端启动后会读取 active 配置并连接飞书 WebSocket，收到 im.message.receive_v1 后进入现有消息队列。"
        >
          <div className="grid gap-4 md:grid-cols-2">
            <StatusItem label="连接状态" value={wsStatus.data?.connected ? "已连接" : "未连接"} />
            <StatusItem label="最后连接时间" value={wsStatus.data?.lastConnectedAt ?? "-"} />
            <StatusItem label="最后事件时间" value={wsStatus.data?.lastEventAt ?? "-"} />
            <StatusItem label="最后错误" value={wsStatus.data?.lastError ?? "-"} />
          </div>
          {wsStatus.error ? <p className="mt-3 text-sm text-destructive">{wsStatus.error.message}</p> : null}
          {wsAction.error ? <p className="mt-3 text-sm text-destructive">{wsAction.error.message}</p> : null}
          {wsAction.result ? (
            <p className={wsAction.result.connected ? "mt-3 text-sm text-emerald-600" : "mt-3 text-sm text-destructive"}>
              {wsAction.result.message ?? (wsAction.result.connected ? "飞书长连接已连接。" : "飞书长连接未连接。")}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={connectWs} disabled={wsAction.submitting || wsStatus.data?.connected === true}>
              {wsAction.submitting ? "处理中..." : "连接"}
            </Button>
            <Button onClick={disconnectWs} disabled={wsAction.submitting || wsStatus.data?.connected !== true}>
              断开
            </Button>
          </div>
        </ConfigSection>
      )}

      <ConfigSection
        title="3. 本系统发送消息到飞书"
        description="AI 生成回复后，本系统会先获取 tenant_access_token，再按 chat_id 调用飞书消息发送 API。"
      >
        <div className="grid gap-4 md:grid-cols-2">
          {form.apiBaseUrl ? (
            <FieldGroup label="飞书 API 地址" helper="默认使用飞书开放平台，私有化环境才需要修改。">
              <Input value={form.apiBaseUrl} onChange={(event) => setForm({ ...form, apiBaseUrl: event.target.value })} />
            </FieldGroup>
          ) : null}
          <FieldGroup label="接收 ID 类型" helper="收到消息后原路回复优先选 chat_id；主动发给个人可选 open_id。">
            <select value={form.receiveIdType} onChange={(event) => setForm({ ...form, receiveIdType: event.target.value })} className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm">
              <option value="chat_id">会话 / 群组（chat_id）</option>
              <option value="open_id">用户（open_id）</option>
              <option value="user_id">用户（user_id）</option>
              <option value="union_id">用户（union_id）</option>
              <option value="email">邮箱（email）</option>
            </select>
          </FieldGroup>
          <FieldGroup label="测试接收 ID" helper={feishuReceiveIdHelper(form.receiveIdType)}>
            <Input value={sendTest.receiveId} onChange={(event) => setSendTest({ ...sendTest, receiveId: event.target.value })} placeholder={feishuReceiveIdPlaceholder(form.receiveIdType)} />
          </FieldGroup>
          <FieldGroup label="测试内容">
            <Input value={sendTest.content} onChange={(event) => setSendTest({ ...sendTest, content: event.target.value })} />
          </FieldGroup>
        </div>
        {sendTestMutation.error ? <p className="mt-3 text-sm text-destructive">{sendTestMutation.error.message}</p> : null}
        {sendTestMutation.result ? <p className="mt-3 text-sm text-emerald-600">测试消息已发送。</p> : null}
        <Button className="mt-4" onClick={testFeishuSend} disabled={sendTestMutation.submitting || sendTest.receiveId.trim().length === 0}>
          {sendTestMutation.submitting ? "正在发送..." : "测试发送"}
        </Button>
      </ConfigSection>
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

function SecretActionInput({
  value,
  channel,
  tenantId,
  secretField,
  placeholder,
  onChange,
  onGenerate
}: {
  value: string;
  channel: string;
  tenantId?: string;
  secretField: "webhookSecret" | "apiKey" | "apiSecret" | "appSecret" | "corpSecret" | "callbackToken" | "encodingAesKey";
  placeholder: string;
  onChange: (value: string) => void;
  onGenerate: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [password, setPassword] = useState("");
  const revealSecret = useMutation<{ value: string }>();
  const canCopy = value.trim().length > 0;
  const needsPasswordReveal = value.includes("****");

  const copySecret = async () => {
    if (!canCopy) {
      return;
    }

    if (needsPasswordReveal) {
      setPasswordDialogOpen(true);
      return;
    }

    await copyText(value);
    showCopied();
  };

  const copyRevealedSecret = async () => {
    const result = await revealSecret.submit(() => adminEndpoints.revealChannelSecret(channel, {
      field: secretField,
      password
    }, tenantId));

    if (result === undefined) {
      return;
    }

    await copyText(result.value);
    setPassword("");
    setPasswordDialogOpen(false);
    showCopied();
  };

  const closePasswordDialog = () => {
    setPassword("");
    setPasswordDialogOpen(false);
  };

  const showCopied = () => {
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_500);
  };

  return (
    <>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Input
          type="password"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          className="min-w-0"
        />
        <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
          <Button type="button" onClick={onGenerate}>生成</Button>
          <Button type="button" onClick={copySecret} disabled={!canCopy}>{copied ? "已复制" : "复制"}</Button>
        </div>
      </div>
      <Dialog
        open={passwordDialogOpen}
        onClose={closePasswordDialog}
        title="复制已保存密钥"
        description="请输入当前登录账号的原始密码。校验通过后只复制一次密钥原文，不会在页面显示。"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={closePasswordDialog}>取消</Button>
            <Button variant="primary" size="sm" onClick={copyRevealedSecret} disabled={password.length === 0 || revealSecret.submitting}>
              {revealSecret.submitting ? "验证中..." : "验证并复制"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <FieldGroup label="登录密码" helper="用于本次二次验证，不会保存到前端。">
            <Input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && password.length > 0 && !revealSecret.submitting) {
                  void copyRevealedSecret();
                }
              }}
              autoFocus
            />
          </FieldGroup>
          {revealSecret.error ? <p className="text-sm text-destructive">{revealSecret.error.message}</p> : null}
        </div>
      </Dialog>
    </>
  );
}

type FeishuReceiveIdType = "chat_id" | "open_id" | "user_id" | "union_id" | "email";

function feishuReceiveIdType(value: string): FeishuReceiveIdType {
  return ["chat_id", "open_id", "user_id", "union_id", "email"].includes(value) ? value as FeishuReceiveIdType : "chat_id";
}

function feishuReceiveIdHelper(value: string): string {
  switch (feishuReceiveIdType(value)) {
    case "open_id": return "填写日志里的 openId，通常是 ou_xxx。";
    case "user_id": return "填写飞书通讯录 user_id，需要应用具备相关通讯录权限。";
    case "union_id": return "填写日志或开放平台接口里的 unionId，通常是 on_xxx。";
    case "email": return "填写用户邮箱，需确认当前飞书发送接口和权限支持。";
    default: return "填写日志里的 chatId，通常是 oc_xxx。";
  }
}

function feishuReceiveIdPlaceholder(value: string): string {
  switch (feishuReceiveIdType(value)) {
    case "open_id": return "ou_xxx";
    case "user_id": return "user_xxx";
    case "union_id": return "on_xxx";
    case "email": return "name@example.com";
    default: return "oc_xxx";
  }
}

function maskedConfigValue(config: ChannelConfig, key: string): string | undefined {
  const value = config.config[key];
  return typeof value === "string" ? `已保存：${value}` : undefined;
}

function maskedSecret(config: ChannelConfig): string | undefined {
  return maskedConfigValue(config, "appSecretMasked");
}

function StatusItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-background px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 break-all text-sm font-medium">{value}</div>
    </div>
  );
}

function webhookPath(channel: string, tenantId: string): string {
  return `/api/channels/${channel}/${tenantId}/webhook`;
}

function libredeskFormFromConfig(config: ChannelConfig): LibredeskForm {
  return {
    status: config.status === "active" ? "active" : "inactive",
    webhookSecret: typeof config.config.webhookSecretMasked === "string" ? config.config.webhookSecretMasked : "",
    apiBaseUrl: typeof config.config.apiBaseUrl === "string" ? config.config.apiBaseUrl : "",
    apiKey: typeof config.config.apiKeyMasked === "string" ? config.config.apiKeyMasked : "",
    apiSecret: typeof config.config.apiSecretMasked === "string" ? config.config.apiSecretMasked : "",
    sendTimeoutMs: typeof config.config.sendTimeoutMs === "number" ? config.config.sendTimeoutMs : 10_000
  };
}

function omnipulseFormFromConfig(config: ChannelConfig): OmnipulseForm {
  return {
    status: config.status === "active" ? "active" : "inactive",
    webhookSecret: typeof config.config.webhookSecretMasked === "string" ? config.config.webhookSecretMasked : "",
    apiBaseUrl: typeof config.config.apiBaseUrl === "string" ? config.config.apiBaseUrl : "",
    apiSecret: typeof config.config.apiSecretMasked === "string" ? config.config.apiSecretMasked : "",
    sendTimeoutMs: typeof config.config.sendTimeoutMs === "number" ? config.config.sendTimeoutMs : 10_000
  };
}

function feishuFormFromConfig(config: ChannelConfig): FeishuForm {
  return {
    externalTenantId: config.externalTenantId ?? "",
    status: config.status === "active" ? "active" : "inactive",
    mode: config.config.mode === "websocket" ? "websocket" : "webhook",
    verificationToken: "",
    clearVerificationToken: false,
    appId: typeof config.config.appId === "string" ? config.config.appId : "",
    appSecret: typeof config.config.appSecretMasked === "string" ? config.config.appSecretMasked : "",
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

function generateSecret(): string {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function copyText(value: string): Promise<void> {
  try {
    await window.navigator.clipboard.writeText(value);
    return;
  } catch {
    copyTextWithHiddenTextarea(value);
  }
}

function copyTextWithHiddenTextarea(value: string): void {
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "0";
  textarea.style.opacity = "0";

  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
}
