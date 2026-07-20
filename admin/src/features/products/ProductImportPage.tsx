import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { FieldGroup, PageHeader } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminEndpoints } from "@/lib/endpoints";
import type { ProductImportJob, ProductImportSnapshotSession, ProductImportSource } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";

type ImportMode = "snapshot" | "server" | "sync";

export function ProductImportPage() {
  const navigate = useNavigate();
  const { activeTenantId } = useActiveTenant();
  const [name, setName] = useState("淘宝商品来源");
  const [url, setUrl] = useState("");
  const [maxItems, setMaxItems] = useState(80);
  const [categoryUrls, setCategoryUrls] = useState("");
  const [itemUrls, setItemUrls] = useState("");
  const [useCleaner, setUseCleaner] = useState(true);
  const [syncApiUrl, setSyncApiUrl] = useState("");
  const [syncApiKey, setSyncApiKey] = useState("");
  const [syncIntervalMinutes, setSyncIntervalMinutes] = useState("60");
  const [snapshotExpiresInMinutes, setSnapshotExpiresInMinutes] = useState("");
  const [importMode, setImportMode] = useState<ImportMode>("snapshot");
  const capabilities = useAsync((signal) => adminEndpoints.listProductImportCapabilities(signal), []);
  const mutation = useMutation<ProductImportJob>();
  const syncMutation = useMutation<ProductImportSource>();
  const syncSources = useAsync((signal) => adminEndpoints.listProductImportSources(activeTenantId, signal), [activeTenantId]);
  const syncJobs = useAsync((signal) => adminEndpoints.listProductImportJobs(activeTenantId, signal), [activeTenantId]);
  const snapshotSessions = useAsync(
    (signal) => adminEndpoints.listProductImportSnapshotSessions(activeTenantId, signal),
    [activeTenantId]
  );
  const snapshotMutation = useMutation<ProductImportSnapshotSession>();
  const cancelSnapshotMutation = useMutation<ProductImportSnapshotSession>();

  const submit = async () => {
    const saved = await syncMutation.submit(() => adminEndpoints.saveProductSync({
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
    if (saved) { syncSources.reload(); syncJobs.reload(); }
  };

  const saveSync = async () => {
    const saved = await syncMutation.submit(() => adminEndpoints.saveProductSync({
      kind: "store_api",
      name: "API同步导入",
      url: syncApiUrl,
      config: { baseUrl: syncApiUrl, storeId: "store-201ec50c-a022-4a54-8a5d-0198716f63e3", token: syncApiKey, pageSize: 100 },
      syncIntervalMinutes: Number(syncIntervalMinutes),
      status: "active"
    }, activeTenantId));
    if (saved) { syncSources.reload(); syncJobs.reload(); }
  };

  const createSnapshotSession = async () => {
    const expiresInMinutes = snapshotExpiresInMinutes.trim().length > 0
      ? Number(snapshotExpiresInMinutes)
      : undefined;
    await snapshotMutation.submit(() => adminEndpoints.createProductImportSnapshotSession(
      expiresInMinutes === undefined ? {} : { expiresInMinutes },
      activeTenantId
    ));
    snapshotSessions.reload();
  };

  const cancelSnapshotSession = async (id: string) => {
    await cancelSnapshotMutation.submit(() => adminEndpoints.cancelProductImportSnapshotSession(id));
    snapshotSessions.reload();
  };

  return (
    <>
      <PageHeader
        title="商品导入"
        description="支持快照导入、服务端链接导入和 API 同步导入。"
        actions={<Link to="/products" className={buttonClasses("outline", "sm")}><ArrowLeft size={14} /> 返回</Link>}
      />
      <ImportModeTabs value={importMode} onChange={setImportMode} />
      {importMode === "snapshot" ? (
        <SnapshotImportPanel
          expiresInMinutes={snapshotExpiresInMinutes}
          onExpiresInMinutesChange={setSnapshotExpiresInMinutes}
          createSession={createSnapshotSession}
          creating={snapshotMutation.submitting}
          createdSession={snapshotMutation.result}
          createError={snapshotMutation.error?.message}
          sessions={snapshotSessions.data ?? []}
          sessionsLoading={snapshotSessions.loading}
          sessionsError={snapshotSessions.error?.message}
          refreshSessions={snapshotSessions.reload}
          cancelSession={cancelSnapshotSession}
          canceling={cancelSnapshotMutation.submitting}
        />
      ) : importMode === "server" ? (
        <AsyncBoundary
          loading={capabilities.loading}
          error={capabilities.error}
          data={capabilities.data}
          onRetry={capabilities.reload}
        >
          {(rows) => (
            <ServerLinkImportPanel
               rows={rows.filter((item) => item.kind !== "store_api")}
               name={name} setName={setName} url={url} setUrl={setUrl} maxItems={maxItems} setMaxItems={setMaxItems}
               categoryUrls={categoryUrls} setCategoryUrls={setCategoryUrls} itemUrls={itemUrls} setItemUrls={setItemUrls}
               useCleaner={useCleaner} setUseCleaner={setUseCleaner}
              error={mutation.error?.message}
              submitting={mutation.submitting}
              submit={submit}
            />
          )}
        </AsyncBoundary>
      ) : (
        <BackgroundSyncPanel apiUrl={syncApiUrl} setApiUrl={setSyncApiUrl} apiKey={syncApiKey} setApiKey={setSyncApiKey}
          interval={syncIntervalMinutes} setInterval={setSyncIntervalMinutes} error={syncMutation.error?.message}
          submitting={syncMutation.submitting} submit={saveSync} source={syncSources.data?.find((item) => item.kind === "store_api")}
           jobs={syncJobs.data?.filter((job) => job.kind === "store_api") ?? []}
           runNow={async () => {
             if (!syncSources.data) return;
             const source = syncSources.data.find((item) => item.kind === "store_api");
             if (!source) return;
             await adminEndpoints.runProductImportSource(source.id);
             syncJobs.reload();
           }} />
      )}
    </>
  );
}

function ImportModeTabs({
  value,
  onChange
}: {
  value: ImportMode;
  onChange: (value: ImportMode) => void;
}) {
  return (
    <div className="mt-5 inline-flex rounded-lg border border-border bg-muted/30 p-1">
      <ImportModeTab active={value === "snapshot"} onClick={() => onChange("snapshot")}>快照导入</ImportModeTab>
      <ImportModeTab active={value === "server"} onClick={() => onChange("server")}>服务端链接导入</ImportModeTab>
      <ImportModeTab active={value === "sync"} onClick={() => onChange("sync")}>API同步导入</ImportModeTab>
    </div>
  );
}

function ImportModeTab({
  active,
  onClick,
  children
}: {
  active: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
        active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function ServerLinkImportPanel({
  rows,
  name, setName, url, setUrl, maxItems, setMaxItems, categoryUrls, setCategoryUrls, itemUrls, setItemUrls,
  useCleaner, setUseCleaner,
  error,
  submitting,
  submit
}: {
  rows: Array<{ kind: string; enabled: boolean }>;
  name: string; setName: (value: string) => void; url: string; setUrl: (value: string) => void;
  maxItems: number; setMaxItems: (value: number) => void; categoryUrls: string; setCategoryUrls: (value: string) => void;
  itemUrls: string; setItemUrls: (value: string) => void; useCleaner: boolean; setUseCleaner: (value: boolean) => void;
  error: string | undefined;
  submitting: boolean;
  submit: () => void;
}) {
  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_320px]">
      <Card className="p-5 space-y-4">
        <h2 className="text-sm font-semibold">服务端链接导入</h2>
        <FieldGroup label="来源平台">
          <div className="flex flex-wrap gap-2">
            {rows.map((item) => (
              <Badge key={item.kind} variant={item.enabled ? "success" : "outline"}>
                {labelKind(item.kind)}{item.enabled ? "" : " · 即将支持"}
              </Badge>
            ))}
          </div>
        </FieldGroup>
        <FieldGroup label="来源名称">
          <Input value={name} onChange={(event) => setName(event.target.value)} />
        </FieldGroup>
        <FieldGroup label="店铺主页链接">
          <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://goodchip.taobao.com" />
        </FieldGroup>
        <FieldGroup label="最大商品数">
          <Input type="number" value={maxItems} onChange={(event) => setMaxItems(Number(event.target.value))} />
        </FieldGroup>
        <details className="rounded-lg border border-border p-4"><summary className="cursor-pointer text-sm font-medium">高级参数</summary>
          <div className="mt-4 space-y-4"><FieldGroup label="分类 URL（每行一个）"><Textarea rows={4} value={categoryUrls} onChange={(event) => setCategoryUrls(event.target.value)} /></FieldGroup>
            <FieldGroup label="单品 URL（每行一个）"><Textarea rows={4} value={itemUrls} onChange={(event) => setItemUrls(event.target.value)} /></FieldGroup>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={useCleaner} onChange={(event) => setUseCleaner(event.target.checked)} />启用 LLM 清洗（配置 ITEM_CLEANER_* 时生效）</label>
          </div></details>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <Button variant="primary" onClick={submit} disabled={submitting || !url}>创建导入任务</Button>
      </Card>
      <Card className="p-5 h-fit">
        <div className="flex items-start gap-2 text-sm">
          <AlertTriangle size={16} className="mt-0.5 text-muted-foreground" />
          <p className="text-muted-foreground">
             服务端链接导入依赖 `ITEM_SCRAPE_USER_DATA_DIR`。快照导入适合人工打开商品页后上传页面快照。
          </p>
        </div>
      </Card>
    </div>
  );
}

function BackgroundSyncPanel({ apiUrl, setApiUrl, apiKey, setApiKey, interval, setInterval, error, submitting, submit, source, jobs, runNow }: {
  apiUrl: string; setApiUrl: (value: string) => void; apiKey: string; setApiKey: (value: string) => void;
  interval: string; setInterval: (value: string) => void; error?: string; submitting: boolean; submit: () => void;
  source?: ProductImportSource; jobs: ProductImportJob[]; runNow: () => Promise<void>;
}) {
  return <div className="mt-5 space-y-5"><Card className="max-w-2xl p-5 space-y-4">
    <div><h2 className="text-sm font-semibold">API同步导入</h2><p className="mt-1 text-sm text-muted-foreground">服务端按同步间隔拉取最新商品，直接更新商品服务列表。</p></div>
    <FieldGroup label="API 地址"><Input value={apiUrl} onChange={(event) => setApiUrl(event.target.value)} placeholder="http://154.219.102.26" /></FieldGroup>
    <FieldGroup label="API Key"><Input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="请输入 API Key" /></FieldGroup>
    <FieldGroup label="同步间隔时间（分钟）"><Input type="number" min={1} value={interval} onChange={(event) => setInterval(event.target.value)} /></FieldGroup>
    {error ? <p className="text-sm text-destructive">{error}</p> : null}
    <Button variant="primary" onClick={submit} disabled={submitting || !apiUrl || !apiKey}>保存同步配置</Button>
  </Card>{source ? <Card className="max-w-2xl p-5"><div className="flex items-center justify-between"><h3 className="text-sm font-semibold">已保存配置</h3><div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => void runNow()}>立即同步</Button><Button size="sm" variant="outline" onClick={() => { setApiUrl(source.url ?? ""); setApiKey(""); setInterval(String(source.syncIntervalMinutes ?? 60)); }}>修改配置</Button></div></div><dl className="mt-3 space-y-2 text-sm"><div><dt className="text-muted-foreground">API 地址</dt><dd className="break-all">{source.url}</dd></div><div><dt className="text-muted-foreground">API Key</dt><dd>{String(source.config.token ?? "未设置")}</dd></div><div><dt className="text-muted-foreground">同步间隔</dt><dd>{source.syncIntervalMinutes ?? "未设置"} 分钟</dd></div><div><dt className="text-muted-foreground">下次同步</dt><dd>{source.nextSyncAt ?? "未安排"}</dd></div></dl></Card> : null}
   <Card className="max-w-2xl p-5"><h3 className="text-sm font-semibold">历史执行记录</h3><div className="mt-3 space-y-2">{jobs.length === 0 ? <p className="text-sm text-muted-foreground">暂无执行记录</p> : jobs.slice(0, 10).map((job) => <div key={job.id} className="flex justify-between border-b border-border pb-2 text-sm"><span>{job.createdAt}</span><span>{job.status}，更新 {String(job.summary.appliedCount ?? job.summary.totalPreview ?? 0)} 条</span></div>)}</div></Card></div>;
}

function SnapshotImportPanel({
  expiresInMinutes,
  onExpiresInMinutesChange,
  createSession,
  creating,
  createdSession,
  createError,
  sessions,
  sessionsLoading,
  sessionsError,
  refreshSessions,
  cancelSession,
  canceling
}: {
  expiresInMinutes: string;
  onExpiresInMinutesChange: (value: string) => void;
  createSession: () => void;
  creating: boolean;
  createdSession: ProductImportSnapshotSession | undefined;
  createError: string | undefined;
  sessions: ProductImportSnapshotSession[];
  sessionsLoading: boolean;
  sessionsError: string | undefined;
  refreshSessions: () => void;
  cancelSession: (id: string) => void;
  canceling: boolean;
}) {
  return (
    <Card className="mt-5 p-5 space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <h2 className="text-sm font-semibold">快照导入</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            生成上传码后，在淘宝商品页打开浏览器插件上传页面快照。不填写时效时默认 5 分钟失效。
          </p>
        </div>
        <Button size="sm" onClick={refreshSessions}>刷新</Button>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="font-medium text-muted-foreground">时效</span>
          <Input
            type="number"
            min={1}
            max={1440}
            value={expiresInMinutes}
            onChange={(event) => onExpiresInMinutesChange(event.target.value)}
            placeholder="默认 5"
            className="w-28"
          />
          <span className="text-muted-foreground">分钟</span>
        </label>
        <Button size="sm" variant="primary" onClick={createSession} disabled={creating}>生成上传码</Button>
        {createError ? <span className="text-sm text-destructive">{createError}</span> : null}
      </div>
      {createdSession?.uploadCode ? <UploadCodeBox session={createdSession} /> : null}
      {sessionsError ? <p className="text-sm text-destructive">{sessionsError}</p> : null}
      <SnapshotSessionList
        sessions={sessions}
        loading={sessionsLoading}
        cancelSession={cancelSession}
        canceling={canceling}
      />
    </Card>
  );
}

function UploadCodeBox({ session }: { session: ProductImportSnapshotSession }) {
  return (
    <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs">
      <div className="font-medium text-muted-foreground">上传码</div>
      <code className="mt-1 block break-all rounded bg-background px-2 py-1 font-mono">
        {session.uploadCode}
      </code>
      <p className="mt-2 text-muted-foreground">过期时间：{session.expiresAt}</p>
    </div>
  );
}

function SnapshotSessionList({
  sessions,
  loading,
  cancelSession,
  canceling
}: {
  sessions: ProductImportSnapshotSession[];
  loading: boolean;
  cancelSession: (id: string) => void;
  canceling: boolean;
}) {
  const navigate = useNavigate();
  const visibleSessions = sessions.filter(shouldShowSnapshotSession);

  if (loading) return <p className="text-sm text-muted-foreground">正在刷新...</p>;
  if (visibleSessions.length === 0) return <p className="text-sm text-muted-foreground">暂无快照上传会话。</p>;

  return (
    <TableContainer>
      <TableHeader>
        <TableRow>
          <TableHead>上传信息</TableHead>
          <TableHead>上传预览</TableHead>
          <TableHead>状态</TableHead>
          <TableHead>操作</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {visibleSessions.map((session) => (
          <TableRow
            key={session.id}
            className={session.uploads.length > 0 ? "cursor-pointer" : undefined}
            onClick={() => {
              const jobId = session.uploads[0]?.jobId;
              if (jobId) navigate(`/products/import/${encodeURIComponent(jobId)}`);
            }}
          >
            <TableCell>
              <div className="font-mono text-xs">{session.id}</div>
              <div className="text-xs text-muted-foreground">过期：{session.expiresAt}</div>
              {session.lastError ? <div className="text-xs text-destructive">{session.lastError}</div> : null}
            </TableCell>
            <TableCell>{renderSnapshotPreview(session)}</TableCell>
            <TableCell>
              <Badge variant={session.status === "uploaded" ? "success" : "outline"}>{statusLabel(session)}</Badge>
            </TableCell>
            <TableCell>
              <div className="flex flex-wrap gap-2">
                {session.status === "pending" || session.status === "uploaded" ? (
                  <Button
                    size="sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      cancelSession(session.id);
                    }}
                    disabled={canceling}
                  >
                    作废
                  </Button>
                ) : null}
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </TableContainer>
  );
}

function shouldShowSnapshotSession(session: ProductImportSnapshotSession): boolean {
  return !(session.status === "expired" && session.lastError === "手动作废" && session.uploads.length === 0);
}

function renderSnapshotPreview(session: ProductImportSnapshotSession) {
  if (session.uploads.length > 0) {
    return (
      <div className="space-y-2">
        {session.uploads.map((upload) => {
          const preview = upload.preview[0];
          return (
            <div key={upload.id} className="border-b border-border/60 pb-2 last:border-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">{upload.createdAt}</span>
                <Link
                  to={`/products/import/${encodeURIComponent(upload.jobId)}`}
                  className={buttonClasses("outline", "sm")}
                  onClick={(event) => event.stopPropagation()}
                >
                  查看预览
                </Link>
              </div>
              {preview
                ? <SnapshotPreviewSummary preview={preview} />
                : <div className="text-sm">{upload.title || "-"}</div>}
            </div>
          );
        })}
      </div>
    );
  }
  const title = typeof session.metadata.title === "string" ? session.metadata.title : "-";
  return <span className="text-sm text-muted-foreground">{title}</span>;
}

function SnapshotPreviewSummary({
  preview
}: {
  preview: ProductImportSnapshotSession["uploads"][number]["preview"][number];
}) {
  return (
    <div className="mt-1">
      <div className="font-medium">{preview.productName}</div>
      <div className="text-xs text-muted-foreground font-mono">
        {preview.productId} · {preview.action} · {preview.confidence}
      </div>
      {preview.spec ? <div className="text-xs text-muted-foreground">规格：{preview.spec}</div> : null}
      {preview.warnings.length > 0 ? (
        <div className="text-xs text-muted-foreground">{preview.warnings.join("；")}</div>
      ) : null}
    </div>
  );
}

function statusLabel(session: ProductImportSnapshotSession): string {
  if (session.status === "expired" && session.lastError === "手动作废") return "已作废";
  const labels: Record<string, string> = {
    pending: "待上传",
    uploaded: "已上传",
    expired: "已过期",
    failed: "失败"
  };
  return labels[session.status] ?? session.status;
}

function splitLines(value: string): string[] {
  return value.split("\n").map((line) => line.trim()).filter(Boolean);
}

function labelKind(kind: string): string {
  const labels: Record<string, string> = {
    taobao: "淘宝",
    jd: "京东",
    pdd: "拼多多",
    "1688": "1688",
    custom_text: "自定义内容"
  };
  return labels[kind] ?? kind;
}
